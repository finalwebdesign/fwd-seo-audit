// Search Console connection, property choice, tracked keywords and rankings.
import crypto from 'node:crypto';
import { config } from './config.js';
import { signToken, verifyToken } from './tokens.js';
import * as google from './google.js';
import { getRankings } from './rankings.js';
import * as db from './db.js';

export function registerGoogleRoutes(app, me) {
  // Step 1: dashboard asks for the Google consent URL.
  app.post('/v1/me/google/connect', { preHandler: me }, async (req, reply) => {
    if (!google.googleConfigured()) return reply.code(503).send({ error: 'Search Console connection is not set up yet.' });
    const returnUrl = String(req.body?.returnUrl || config.dashboardUrl);
    if (!returnUrl.startsWith(`${config.dashboardOrigin}/`)) return reply.code(400).send({ error: 'Invalid return URL' });
    const state = signToken({ typ: 'oauth', sub: req.account.id, ret: returnUrl }, 15 * 60);
    return { url: google.authUrl(state) };
  });

  // Step 2: Google sends the browser back here (public route, no API key).
  app.get('/oauth/google/callback', async (req, reply) => {
    const { code, state, error } = req.query || {};
    const payload = verifyToken(state, 'oauth');
    if (!payload || !db.useTokenOnce(payload.jti, payload.exp)) {
      return reply.code(400).type('text/plain').send('This link has expired. Go back to your SEO dashboard and try again.');
    }
    const back = (params) => {
      const u = new URL(payload.ret);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      return reply.redirect(u.href);
    };
    if (error || !code) return back({ gsc_error: error === 'access_denied' ? 'You cancelled the Google connection.' : 'Google did not complete the connection.' });
    const account = db.getAccount(payload.sub);
    if (!account || account.status !== 'active') return back({ gsc_error: 'Your subscription is not active.' });
    try {
      await google.connect(account.id, String(code));
      // Match each website to its Search Console property where we can.
      const props = await google.listProperties(account.id);
      for (const site of db.listSites(account.id)) {
        if (!site.gsc_property) {
          const match = google.matchProperty(site.url, props);
          if (match) db.setSiteProperty(site.id, match);
        }
      }
      return back({ gsc: 'connected' });
    } catch (err) {
      req.log.warn({ err }, 'google connect failed');
      return back({ gsc_error: err.message });
    }
  });

  app.delete('/v1/me/google', { preHandler: me }, async (req) => {
    await google.disconnect(req.account.id);
    return { ok: true };
  });

  app.get('/v1/me/google/properties', { preHandler: me }, async (req, reply) => {
    try {
      return { properties: await google.listProperties(req.account.id) };
    } catch (err) {
      return googleError(reply, err);
    }
  });

  app.post('/v1/me/sites/:siteId/property', { preHandler: me }, async (req, reply) => {
    const site = db.getSite(req.account.id, req.params.siteId);
    if (!site) return reply.code(404).send({ error: 'Website not found' });
    try {
      const props = await google.listProperties(req.account.id);
      const property = String(req.body?.property || '');
      if (!props.some((p) => p.property === property)) return reply.code(400).send({ error: 'That Search Console property is not available on your Google account.' });
      db.setSiteProperty(site.id, property);
      return { ok: true, property };
    } catch (err) {
      return googleError(reply, err);
    }
  });

  app.post('/v1/me/sites/:siteId/keywords', { preHandler: me }, async (req, reply) => {
    const site = db.getSite(req.account.id, req.params.siteId);
    if (!site) return reply.code(404).send({ error: 'Website not found' });
    const raw = Array.isArray(req.body?.keywords) ? req.body.keywords : String(req.body?.keywords || '').split(/[\n,]/);
    const words = [...new Set(raw.map((k) => String(k).trim().toLowerCase().replace(/\s+/g, ' ')).filter((k) => k && k.length <= 120))];
    if (!words.length) return reply.code(400).send({ error: 'Enter at least one keyword.' });
    const used = db.countKeywordsForAccount(req.account.id);
    const room = req.plan.keywords - used;
    if (room <= 0) return reply.code(403).send({ error: `Your ${req.plan.label} plan tracks up to ${req.plan.keywords} keywords.` });
    let added = 0;
    for (const keyword of words.slice(0, room)) if (db.addKeyword({ id: crypto.randomUUID(), siteId: site.id, keyword })) added++;
    return reply.code(201).send({ added, skipped: words.length - Math.min(words.length, room), keywords: db.listKeywords(site.id) });
  });

  app.delete('/v1/me/sites/:siteId/keywords/:keywordId', { preHandler: me }, async (req, reply) => {
    const site = db.getSite(req.account.id, req.params.siteId);
    if (!site || !db.removeKeyword(site.id, req.params.keywordId)) return reply.code(404).send({ error: 'Keyword not found' });
    return { ok: true };
  });

  app.get('/v1/me/sites/:siteId/rankings', { preHandler: me }, async (req, reply) => {
    const site = db.getSite(req.account.id, req.params.siteId);
    if (!site) return reply.code(404).send({ error: 'Website not found' });
    if (!db.getGoogleConnection(req.account.id)) return reply.code(409).send({ error: 'Connect Google Search Console to see your rankings.', needs: 'connect' });
    if (!site.gsc_property) return reply.code(409).send({ error: 'Choose which Search Console property belongs to this website.', needs: 'property' });
    try {
      return await getRankings(req.account, site, { fresh: req.query?.fresh === '1' });
    } catch (err) {
      return googleError(reply, err);
    }
  });
}

function googleError(reply, err) {
  if (err.notConnected) return reply.code(409).send({ error: err.message, needs: 'connect' });
  if (err.status === 403) return reply.code(409).send({ error: 'Your Google account no longer has access to this Search Console property.', needs: 'property' });
  reply.log?.warn?.({ err }, 'google api error');
  return reply.code(502).send({ error: 'Google Search Console did not respond. Please try again shortly.' });
}
