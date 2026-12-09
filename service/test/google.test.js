process.env.ALLOW_PRIVATE_HOSTS = '1';
process.env.NODE_ENV = 'test';
process.env.API_KEY = 'test-key';
process.env.PUBLIC_URL = 'https://audit.test';
process.env.DASHBOARD_ORIGIN = 'https://site.test';
process.env.GOOGLE_CLIENT_ID = 'cid';
process.env.GOOGLE_CLIENT_SECRET = 'secret';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGoogleMock } from './google-mock.js';

const mock = await startGoogleMock();
process.env.GOOGLE_TOKEN_URL = `${mock.base}/token`;
process.env.GOOGLE_API_BASE = mock.base;

const { openDb } = await import('../src/db.js');
const { buildApp } = await import('../src/app.js');
const { encrypt, decrypt } = await import('../src/crypto.js');

let app;
before(() => {
  openDb(':memory:');
  app = buildApp();
});
after(() => mock.server.close());

const key = { 'x-api-key': 'test-key' };
const req = (method, url, payload, headers = {}) => app.inject({ method, url, payload, headers: { ...key, ...headers } });

test('encryption round trip', () => {
  const blob = encrypt('secret-refresh-token');
  assert.notEqual(blob, 'secret-refresh-token');
  assert.equal(decrypt(blob), 'secret-refresh-token');
});

test('connect Search Console, track keywords, read rankings, disconnect', async () => {
  const account = (await req('POST', '/v1/accounts', { externalId: 'g1', email: 'g@example.com', plan: 'pro', site: 'http://127.0.0.1:9' })).json();
  const { token } = (await req('POST', `/v1/accounts/${account.id}/login-token`, {})).json();
  const s = { 'x-account-session': (await req('POST', '/v1/sessions', { loginToken: token })).json().session };

  let me = (await req('GET', '/v1/me', null, s)).json();
  assert.deepEqual(me.google, { configured: true, connected: false });
  const siteId = me.sites[0].id;

  assert.equal((await req('GET', `/v1/me/sites/${siteId}/rankings`, null, s)).json().needs, 'connect');
  assert.equal((await req('POST', '/v1/me/google/connect', { returnUrl: 'https://evil.test/x' }, s)).statusCode, 400);

  const { url } = (await req('POST', '/v1/me/google/connect', { returnUrl: 'https://site.test/dash/' }, s)).json();
  const authUrl = new URL(url);
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'https://audit.test/oauth/google/callback');
  const state = authUrl.searchParams.get('state');

  // The callback is public (no API key).
  const cb = await app.inject({ method: 'GET', url: `/oauth/google/callback?code=good-code&state=${encodeURIComponent(state)}` });
  assert.equal(cb.statusCode, 302);
  assert.equal(new URL(cb.headers.location).searchParams.get('gsc'), 'connected');
  const replay = await app.inject({ method: 'GET', url: `/oauth/google/callback?code=good-code&state=${encodeURIComponent(state)}` });
  assert.equal(replay.statusCode, 400, 'state can only be used once');

  me = (await req('GET', '/v1/me', null, s)).json();
  assert.equal(me.google.connected, true);
  assert.equal(me.sites[0].gsc_property, 'sc-domain:127.0.0.1', 'property auto-matched');

  assert.equal((await req('POST', `/v1/me/sites/${siteId}/property`, { property: 'https://not-mine.com/' }, s)).statusCode, 400);

  const kw = await req('POST', `/v1/me/sites/${siteId}/keywords`, { keywords: 'Web Design Miami, seo audit\nweb design miami' }, s);
  assert.equal(kw.statusCode, 201);
  assert.equal(kw.json().added, 2);

  const r = await req('GET', `/v1/me/sites/${siteId}/rankings`, null, s);
  assert.equal(r.statusCode, 200, r.body);
  const data = r.json();
  assert.equal(data.totals.current.clicks, 120);
  assert.equal(data.topQueries[0].query, 'web design miami');
  const tracked = data.tracked.find((t) => t.keyword === 'web design miami');
  assert.equal(tracked.position, 5);
  assert.equal(tracked.change, 4, 'moved up from 9 to 5');
  assert.equal(data.tracked.find((t) => t.keyword === 'seo audit').position, null);
  const regexCall = mock.calls.find((c) => c.body.includes('includingRegex'));
  assert.match(JSON.parse(regexCall.body).dimensionFilterGroups[0].filters[0].expression, /^\^\(seo audit\|web design miami\)\$$/);

  await req('DELETE', '/v1/me/google', null, s);
  me = (await req('GET', '/v1/me', null, s)).json();
  assert.equal(me.google.connected, false);
  assert.equal(me.sites[0].gsc_property, null);
});

test('keyword limit follows the plan', async () => {
  const account = (await req('POST', '/v1/accounts', { externalId: 'g2', email: 'k@example.com', plan: 'pro', site: 'http://127.0.0.1:9' })).json();
  const { token } = (await req('POST', `/v1/accounts/${account.id}/login-token`, {})).json();
  const s = { 'x-account-session': (await req('POST', '/v1/sessions', { loginToken: token })).json().session };
  const siteId = (await req('GET', '/v1/me', null, s)).json().sites[0].id;
  const many = Array.from({ length: 105 }, (_, i) => `kw ${i}`);
  const res = (await req('POST', `/v1/me/sites/${siteId}/keywords`, { keywords: many }, s)).json();
  assert.equal(res.added, 100);
  assert.equal(res.skipped, 5);
  assert.equal((await req('POST', `/v1/me/sites/${siteId}/keywords`, { keywords: ['one more'] }, s)).statusCode, 403);
});
