process.env.ALLOW_PRIVATE_HOSTS = '1';
process.env.NODE_ENV = 'test';
process.env.API_KEY = 'test-key';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFixture } from './fixture-site.js';

const { runAudit } = await import('../src/audit.js');
const { parseRobots, isAllowed } = await import('../src/robots.js');
const { isPrivateIp, normaliseSiteUrl } = await import('../src/safety.js');

let fixture;
before(async () => {
  fixture = await startFixture();
});
after(() => fixture.server.close());

test('full audit finds the planted problems', async () => {
  const result = await runAudit(new URL(fixture.base), { maxPages: 20, pagespeed: false });
  assert.equal(result.ok, true);
  const ids = result.issues.map((i) => i.id);
  for (const expected of ['broken', 'dupTitle', 'noH1', 'multiH1', 'thin', 'alt', 'redirectChain', 'noindexPages', 'https', 'missingDesc']) {
    assert.ok(ids.includes(expected), `expected issue ${expected}, got ${ids.join(', ')}`);
  }
  assert.ok(!result.pages.some((p) => p.url.includes('/private/')), 'robots.txt disallowed page must not be crawled');
  assert.ok(result.summary.blockedByRobots >= 1);
  assert.ok(result.passed.some((p) => p.title.startsWith('Structured data found: Organization')));
  assert.ok(result.score.overall > 0 && result.score.overall < 100);
  assert.match(result.score.grade, /^[A-F]$/);
});

test('robots parser handles groups and wildcards', () => {
  const r = parseRobots('User-agent: googlebot\nDisallow: /*.pdf$\nAllow: /private/ok\nDisallow: /private\n\nUser-agent: *\nDisallow: /');
  assert.equal(isAllowed(r, 'googlebot', '/files/a.pdf'), false);
  assert.equal(isAllowed(r, 'googlebot', '/files/a.pdf?x'), true);
  assert.equal(isAllowed(r, 'googlebot', '/private/ok'), true);
  assert.equal(isAllowed(r, 'googlebot', '/private/no'), false);
  assert.equal(isAllowed(r, 'bingbot', '/anything'), false);
});

test('private addresses are blocked', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '104.21.3.4', '2606:4700::1']) assert.equal(isPrivateIp(ip), false, ip);
});

test('site URL normalisation', () => {
  assert.equal(normaliseSiteUrl('example.com').href, 'https://example.com/');
  assert.throws(() => normaliseSiteUrl('ftp://example.com'));
  assert.throws(() => normaliseSiteUrl(''));
});
