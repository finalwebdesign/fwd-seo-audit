process.env.ALLOW_PRIVATE_HOSTS = '1';
process.env.NODE_ENV = 'test';
process.env.API_KEY = 'test-key';
process.env.FREE_DAILY_LIMIT = '2';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFixture } from './fixture-site.js';

const { openDb } = await import('../src/db.js');
const { buildApp } = await import('../src/app.js');

let fixture;
let app;
before(async () => {
  fixture = await startFixture();
  openDb(':memory:');
  app = buildApp();
});
after(() => fixture.server.close());

const headers = { 'x-api-key': 'test-key' };

test('rejects missing API key', async () => {
  const res = await app.inject({ method: 'POST', url: '/v1/audits', payload: {} });
  assert.equal(res.statusCode, 401);
});

test('validates email', async () => {
  const res = await app.inject({ method: 'POST', url: '/v1/audits', headers, payload: { url: fixture.base, email: 'nope' } });
  assert.equal(res.statusCode, 400);
});

test('runs an audit, reuses the cached result, and rate limits', async () => {
  const start = await app.inject({ method: 'POST', url: '/v1/audits', headers, payload: { url: fixture.base, email: 'a@example.com', ip: '1.2.3.4' } });
  assert.equal(start.statusCode, 202);
  const { id } = start.json();
  let audit;
  for (let i = 0; i < 100; i++) {
    audit = (await app.inject({ method: 'GET', url: `/v1/audits/${id}`, headers })).json();
    if (audit.status === 'done' || audit.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(audit.status, 'done', audit.error);
  assert.ok(audit.result.issues.length > 0);

  const again = await app.inject({ method: 'POST', url: '/v1/audits', headers, payload: { url: fixture.base, email: 'a@example.com', ip: '1.2.3.4' } });
  assert.equal(again.json().status, 'done');

  const other = 'http://localhost:' + new URL(fixture.base).port;
  const limited = await app.inject({ method: 'POST', url: '/v1/audits', headers, payload: { url: other, email: 'a@example.com', ip: '1.2.3.4' } });
  assert.equal(limited.statusCode, 429);
});
