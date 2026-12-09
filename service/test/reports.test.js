process.env.ALLOW_PRIVATE_HOSTS = '1';
process.env.NODE_ENV = 'test';
process.env.API_KEY = 'test-key';
process.env.SMTP_URL = 'json';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFixture } from './fixture-site.js';

const db = await import('../src/db.js');
const { scheduleMonthlyReports, reportPeriod, buildReportEmail } = await import('../src/reports.js');
const { sentMail } = await import('../src/mailer.js');

let fixture;
before(async () => {
  fixture = await startFixture();
  db.openDb(':memory:');
});
after(() => fixture.server.close());

const waitFor = async (fn) => {
  for (let i = 0; i < 150; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
};

test('report period is the month that just ended', () => {
  assert.equal(reportPeriod(new Date('2026-12-01T05:00:00Z')), '2026-11');
  assert.equal(reportPeriod(new Date('2027-01-01T05:00:00Z')), '2026-12');
});

test('monthly run scans each active site once and emails the subscriber', async () => {
  const a = db.upsertAccount({ id: 'acc-1', externalId: 'r1', email: 'owner@client.com', name: 'Client Co', plan: 'pro' });
  db.addSite({ id: 'site-1', accountId: a.id, url: fixture.base });
  const suspended = db.upsertAccount({ id: 'acc-2', externalId: 'r2', email: 'gone@client.com', plan: 'pro', status: 'suspended' });
  db.addSite({ id: 'site-2', accountId: suspended.id, url: fixture.base });

  const when = new Date('2026-12-01T06:00:00Z');
  assert.equal(scheduleMonthlyReports(when), 1);
  assert.equal(scheduleMonthlyReports(when), 0, 'a running report is not started twice');
  await waitFor(() => db.getReportRun('site-1', '2026-11')?.status === 'sent');
  assert.equal(scheduleMonthlyReports(when), 0, 'a sent report is not repeated');

  assert.equal(sentMail.length, 1);
  assert.equal(sentMail[0].to[0].address, 'owner@client.com');
  assert.match(sentMail[0].subject, /^November 2026 SEO report for 127\.0\.0\.1:\d+: \d+\/100$/);
  assert.match(sentMail[0].html, /Top things to fix/);

  // Scheduled scans do not use up the subscriber's monthly scans.
  assert.equal(db.countAccountAuditsSince(a.id, '2000-01-01'), 0);
});

test('email shows Search Console numbers and escapes text', () => {
  const audit = { score: { overall: 70, grade: 'C' }, summary: { pagesCrawled: 5, critical: 1, warnings: 2 }, issues: [{ id: 'x', title: '<script>', fix: 'Fix it' }] };
  const html = buildReportEmail({
    account: { name: 'Co' },
    site: { url: 'https://client.com' },
    period: '2026-11',
    audit,
    previous: { score: { overall: 60 }, issues: [] },
    rankings: { totals: { current: { clicks: 10, impressions: 100, position: 8 }, previous: { clicks: 5, impressions: 90, position: 9 } }, tracked: [{ keyword: 'seo', position: 4, change: 2 }] },
    whiteLabel: false,
  });
  assert.ok(!html.includes('<script>'));
  assert.match(html, /\+10<\/span> since last report/);
  assert.match(html, /Your keywords/);
});
