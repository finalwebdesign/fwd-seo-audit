process.env.ALLOW_PRIVATE_HOSTS = '1';
process.env.NODE_ENV = 'test';
process.env.API_KEY = 'test-key';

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

const key = { 'x-api-key': 'test-key' };
const post = (url, payload, headers = {}) => app.inject({ method: 'POST', url, payload, headers: { ...key, ...headers } });
const get = (url, headers = {}) => app.inject({ method: 'GET', url, headers: { ...key, ...headers } });

async function login(accountId) {
  const { token } = (await post(`/v1/accounts/${accountId}/login-token`, {})).json();
  const res = await post('/v1/sessions', { loginToken: token });
  return { res, token };
}

test('WHMCS lifecycle: create, login once, run a scan, suspend, upgrade', async () => {
  const created = await post('/v1/accounts', { externalId: 'whmcs-101', email: 'Client@Example.com', plan: 'pro', site: fixture.base });
  assert.equal(created.statusCode, 201);
  const account = created.json();
  assert.equal(account.email, 'client@example.com');
  assert.equal(account.plan.sites, 1);

  // Re-provisioning the same WHMCS service updates, not duplicates.
  const again = (await post('/v1/accounts', { externalId: 'whmcs-101', email: 'client@example.com', plan: 'pro' })).json();
  assert.equal(again.id, account.id);

  const { res, token } = await login(account.id);
  assert.equal(res.statusCode, 200);
  const session = { 'x-account-session': res.json().session };
  const reused = await post('/v1/sessions', { loginToken: token });
  assert.equal(reused.statusCode, 401, 'login links work once');

  const meRes = await get('/v1/me', session);
  assert.equal(meRes.statusCode, 200);
  const me = meRes.json();
  assert.equal(me.sites.length, 1);

  const extra = await post('/v1/me/sites', { url: 'another-site.com' }, session);
  assert.equal(extra.statusCode, 403, 'Pro is limited to one site');

  const scan = await post(`/v1/me/sites/${me.sites[0].id}/audits`, {}, session);
  assert.equal(scan.statusCode, 202);
  const { id } = scan.json();
  let audit;
  for (let i = 0; i < 100; i++) {
    audit = (await get(`/v1/me/audits/${id}`, session)).json();
    if (['done', 'failed'].includes(audit.status)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(audit.status, 'done', audit.error);

  // Paid audits are not visible through the public free-audit endpoint.
  assert.equal((await get(`/v1/audits/${id}`)).statusCode, 404);

  await post(`/v1/accounts/${account.id}/status`, { status: 'suspended' });
  assert.equal((await get('/v1/me', session)).statusCode, 403);
  assert.equal((await post(`/v1/accounts/${account.id}/login-token`, {})).statusCode, 403);

  await post(`/v1/accounts/${account.id}/status`, { status: 'active' });
  await post(`/v1/accounts/${account.id}/plan`, { plan: 'business' });
  const upgraded = (await get('/v1/me', session)).json();
  assert.equal(upgraded.account.plan.key, 'business');
  assert.equal((await post('/v1/me/sites', { url: 'another-site.com' }, session)).statusCode, 201);
});

test('rejects forged sessions and bad plans', async () => {
  assert.equal((await get('/v1/me', { 'x-account-session': 'abc.def' })).statusCode, 401);
  assert.equal((await post('/v1/accounts', { externalId: 'x', email: 'a@b.co', plan: 'gold' })).statusCode, 400);
});
