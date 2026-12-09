// Subscriber accounts. Admin routes are called by the WHMCS module; /v1/me routes by the
// WordPress dashboard on behalf of a logged-in subscriber (X-Account-Session header).
import crypto from 'node:crypto';
import { getPlan, PLANS } from './plans.js';
import { signToken, verifyToken } from './tokens.js';
import { normaliseSiteUrl } from './safety.js';
import { enqueueAudit } from './queue.js';
import * as db from './db.js';
import { registerGoogleRoutes } from './googleRoutes.js';
import { googleConfigured } from './google.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STATUSES = ['active', 'suspended', 'terminated'];
const LOGIN_TTL = 10 * 60;
const SESSION_TTL = 30 * 24 * 3600;

function publicAccount(a) {
  const plan = getPlan(a.plan);
  return { id: a.id, email: a.email, name: a.name, status: a.status, plan: { ...plan } };
}

function monthStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

export function registerAccountRoutes(app) {
  // ---- Admin (WHMCS) ----
  app.post('/v1/accounts', async (req, reply) => {
    const { externalId, email, name, plan, site } = req.body || {};
    if (!externalId) return reply.code(400).send({ error: 'externalId is required' });
    if (!EMAIL.test(String(email || ''))) return reply.code(400).send({ error: 'A valid email is required' });
    if (!getPlan(plan)) return reply.code(400).send({ error: `plan must be one of: ${Object.keys(PLANS).join(', ')}` });
    const account = db.upsertAccount({ id: crypto.randomUUID(), externalId: String(externalId), email: String(email).toLowerCase(), name, plan, status: 'active' });
    if (site && db.listSites(account.id).length === 0) {
      try {
        db.addSite({ id: crypto.randomUUID(), accountId: account.id, url: normaliseSiteUrl(site).origin });
      } catch {
        /* a bad domain on the order should not block provisioning */
      }
    }
    return reply.code(201).send(publicAccount(account));
  });

  app.get('/v1/accounts/by-external/:externalId', async (req, reply) => {
    const a = db.getAccountByExternal(req.params.externalId);
    return a ? publicAccount(a) : reply.code(404).send({ error: 'Account not found' });
  });

  app.post('/v1/accounts/:id/status', async (req, reply) => {
    const a = db.getAccount(req.params.id);
    if (!a) return reply.code(404).send({ error: 'Account not found' });
    const status = req.body?.status;
    if (!STATUSES.includes(status)) return reply.code(400).send({ error: `status must be one of: ${STATUSES.join(', ')}` });
    return publicAccount(db.setAccountFields(a.id, { status }));
  });

  app.post('/v1/accounts/:id/plan', async (req, reply) => {
    const a = db.getAccount(req.params.id);
    if (!a) return reply.code(404).send({ error: 'Account not found' });
    if (!getPlan(req.body?.plan)) return reply.code(400).send({ error: 'Unknown plan' });
    return publicAccount(db.setAccountFields(a.id, { plan: req.body.plan }));
  });

  // A short-lived, one-time link that logs the subscriber into the dashboard.
  app.post('/v1/accounts/:id/login-token', async (req, reply) => {
    const a = db.getAccount(req.params.id);
    if (!a) return reply.code(404).send({ error: 'Account not found' });
    if (a.status !== 'active') return reply.code(403).send({ error: 'This subscription is not active.' });
    return { token: signToken({ typ: 'login', sub: a.id }, LOGIN_TTL), expiresIn: LOGIN_TTL };
  });

  // Exchanges a login token for a 30-day session token.
  app.post('/v1/sessions', async (req, reply) => {
    const payload = verifyToken(req.body?.loginToken, 'login');
    if (!payload || !db.useTokenOnce(payload.jti, payload.exp)) {
      return reply.code(401).send({ error: 'This login link has expired. Open the dashboard again from your client area.' });
    }
    const a = db.getAccount(payload.sub);
    if (!a || a.status !== 'active') return reply.code(403).send({ error: 'This subscription is not active.' });
    return { session: signToken({ typ: 'session', sub: a.id }, SESSION_TTL), expiresIn: SESSION_TTL, account: publicAccount(a) };
  });

  // ---- Subscriber (/v1/me) ----
  const me = async (req, reply) => {
    const payload = verifyToken(req.headers['x-account-session'], 'session');
    const a = payload && db.getAccount(payload.sub);
    if (!a) return reply.code(401).send({ error: 'Please log in again from your client area.' });
    if (a.status !== 'active') return reply.code(403).send({ error: 'Your subscription is not active. Please check your billing in the client area.' });
    req.account = a;
    req.plan = getPlan(a.plan);
  };

  app.get('/v1/me', { preHandler: me }, async (req) => {
    const used = db.countAccountAuditsSince(req.account.id, monthStart());
    return {
      account: publicAccount(req.account),
      usage: { scansThisMonth: used, scansPerMonth: req.plan.scansPerMonth },
      google: { configured: googleConfigured(), connected: Boolean(db.getGoogleConnection(req.account.id)) },
      keywordsUsed: db.countKeywordsForAccount(req.account.id),
      sites: db.listSites(req.account.id).map((s) => ({ ...s, keywords: db.listKeywords(s.id) })),
      audits: db.listAccountAudits(req.account.id, 30),
    };
  });

  app.post('/v1/me/sites', { preHandler: me }, async (req, reply) => {
    let url;
    try {
      url = normaliseSiteUrl(req.body?.url);
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }
    const sites = db.listSites(req.account.id);
    if (sites.some((s) => s.url === url.origin)) return reply.code(409).send({ error: 'That website is already in your account.' });
    if (sites.length >= req.plan.sites) {
      return reply.code(403).send({ error: `Your ${req.plan.label} plan includes ${req.plan.sites} website(s). Upgrade to add more.` });
    }
    return reply.code(201).send(db.addSite({ id: crypto.randomUUID(), accountId: req.account.id, url: url.origin }));
  });

  app.delete('/v1/me/sites/:siteId', { preHandler: me }, async (req, reply) => {
    return db.removeSite(req.account.id, req.params.siteId) ? { ok: true } : reply.code(404).send({ error: 'Website not found' });
  });

  app.post('/v1/me/sites/:siteId/audits', { preHandler: me }, async (req, reply) => {
    const site = db.getSite(req.account.id, req.params.siteId);
    if (!site) return reply.code(404).send({ error: 'Website not found' });
    if (db.hasRunningAudit(site.id)) return reply.code(409).send({ error: 'A scan of this website is already running.' });
    if (db.countAccountAuditsSince(req.account.id, monthStart()) >= req.plan.scansPerMonth) {
      return reply.code(429).send({ error: `You have used all ${req.plan.scansPerMonth} scans for this month.` });
    }
    const id = crypto.randomUUID();
    db.createAccountAudit({ id, site: site.url, siteId: site.id, accountId: req.account.id });
    enqueueAudit({ id, url: new URL(site.url), maxPages: req.plan.maxPages });
    return reply.code(202).send({ id, status: 'queued' });
  });

  registerGoogleRoutes(app, me);

  app.get('/v1/me/audits/:auditId', { preHandler: me }, async (req, reply) => {
    const audit = db.getAudit(req.params.auditId);
    if (!audit || audit.account_id !== req.account.id) return reply.code(404).send({ error: 'Audit not found' });
    const { id, site, status, progress, error, result, created_at: createdAt, finished_at: finishedAt } = audit;
    return { id, site, status, progress, error, createdAt, finishedAt, result };
  });
}
