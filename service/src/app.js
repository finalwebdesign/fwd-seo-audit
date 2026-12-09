// HTTP API used by the WordPress plugin (server to server).
import Fastify from 'fastify';
import crypto from 'node:crypto';
import { config } from './config.js';
import { normaliseSiteUrl } from './safety.js';
import { createAudit, getAudit, updateAudit, countRecent, findCached } from './db.js';
import { enqueueAudit, queueStats } from './queue.js';
import { verifyTurnstile } from './turnstile.js';
import { registerAccountRoutes } from './accountRoutes.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', bodyLimit: 32 * 1024 });

  app.get('/health', async () => ({ ok: true, queue: queueStats() }));

  app.addHook('onRequest', async (req, reply) => {
    if (req.url === '/health' || req.url.startsWith('/oauth/')) return;
    const key = req.headers['x-api-key'] || '';
    const ok = config.apiKey && key.length === config.apiKey.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(config.apiKey));
    if (!ok) return reply.code(401).send({ error: 'Unauthorized' });
  });

  // Start a free audit. Body: { url, email, ip, turnstileToken }
  app.post('/v1/audits', async (req, reply) => {
    const { url, email, ip, turnstileToken } = req.body || {};
    let site;
    try {
      site = normaliseSiteUrl(url);
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!EMAIL.test(cleanEmail)) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (!(await verifyTurnstile(turnstileToken, ip))) return reply.code(400).send({ error: 'Please complete the security check and try again.' });

    const cached = findCached(site.origin, config.cacheHours);
    const recent = countRecent({ email: cleanEmail, ip });
    if (!cached && (recent.byEmail >= config.freeDailyLimit || recent.byIp >= config.freeDailyLimit * 2)) {
      return reply.code(429).send({ error: 'You have reached today\'s limit of free audits. Try again tomorrow, or subscribe for unlimited audits.' });
    }
    const id = crypto.randomUUID();
    createAudit({ id, site: site.origin, email: cleanEmail, ip });
    if (cached) {
      // Same site audited recently: reuse that result instead of crawling again.
      const prev = getAudit(cached);
      updateAudit(id, { status: 'done', progress: 100, result: JSON.stringify(prev.result), finished_at: new Date().toISOString() });
    } else {
      enqueueAudit({ id, url: site, maxPages: config.freeMaxPages });
    }
    return reply.code(202).send({ id, site: site.origin, status: cached ? 'done' : 'queued' });
  });

  app.get('/v1/audits/:id', async (req, reply) => {
    const audit = getAudit(req.params.id);
    if (!audit || audit.tier !== 'free') return reply.code(404).send({ error: 'Audit not found' });
    const { id, site, status, progress, error, result, created_at: createdAt, finished_at: finishedAt } = audit;
    return { id, site, status, progress, error, createdAt, finishedAt, result };
  });

  registerAccountRoutes(app);

  return app;
}
