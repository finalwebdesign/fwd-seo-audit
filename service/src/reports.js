// Monthly report emails for subscribers: a fresh full scan, compared with last month,
// plus Search Console clicks and keyword positions when connected.
import crypto from 'node:crypto';
import { config } from './config.js';
import { getPlan } from './plans.js';
import { enqueueAudit } from './queue.js';
import { getRankings } from './rankings.js';
import { sendMail } from './mailer.js';
import * as db from './db.js';

const MAX_ATTEMPTS = 3;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** "2026-11" for a run on any day of December 2026: the report covers the month that just ended. */
export function reportPeriod(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

export function monthName(period) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Starts this month's report for every active site that does not have one yet. */
export function scheduleMonthlyReports(now = new Date()) {
  const period = reportPeriod(now);
  let started = 0;
  for (const site of db.activeSitesForReports()) {
    const run = db.getReportRun(site.id, period);
    if (run && (run.status !== 'pending' || run.attempts >= MAX_ATTEMPTS)) continue;
    if (run?.audit_id) {
      const audit = db.getAudit(run.audit_id);
      if (audit && ['queued', 'running'].includes(audit.status)) continue;
    }
    startRun(site, period, (run?.attempts || 0) + 1);
    started++;
  }
  return started;
}

function startRun(site, period, attempts) {
  const id = crypto.randomUUID();
  const plan = getPlan(site.plan);
  db.createAccountAudit({ id, site: site.url, siteId: site.id, accountId: site.account_id, scheduled: true });
  db.setReportRun(site.id, period, { audit_id: id, status: 'pending', attempts });
  enqueueAudit({ id, url: new URL(site.url), maxPages: plan.maxPages, onDone: () => finishRun(site.id, period, id) });
}

export async function finishRun(siteId, period, auditId) {
  const audit = db.getAudit(auditId);
  const run = db.getReportRun(siteId, period);
  if (!audit || audit.status !== 'done') {
    if (run.attempts >= MAX_ATTEMPTS) db.setReportRun(siteId, period, { status: 'failed', error: audit?.error || 'Audit failed' });
    return;
  }
  const account = db.getAccount(audit.account_id);
  const site = db.getSite(account.id, siteId);
  if (!account || account.status !== 'active' || !site) return db.setReportRun(siteId, period, { status: 'skipped' });

  const previous = db.previousDoneAudit(siteId, audit.created_at);
  let rankings = null;
  if (db.getGoogleConnection(account.id) && site.gsc_property) {
    rankings = await getRankings(account, site, { fresh: true }).catch(() => null);
  }
  const plan = getPlan(account.plan);
  const html = buildReportEmail({ account, site, period, audit: audit.result, previous: previous?.result, rankings, whiteLabel: plan.whiteLabel });
  try {
    await sendMail({
      to: account.email,
      subject: `${monthName(period)} SEO report for ${site.url.replace(/^https?:\/\//, '')}: ${audit.result.score.overall}/100`,
      html,
    });
    db.setReportRun(siteId, period, { status: 'sent', sent_at: new Date().toISOString(), error: null });
  } catch (err) {
    db.setReportRun(siteId, period, { status: 'failed', error: err.message });
    console.error('monthly report email failed', err);
  }
}

function delta(now, before, { lowerIsBetter = false, suffix = '' } = {}) {
  if (now == null || before == null) return '';
  const diff = Math.round((now - before) * 10) / 10;
  if (!diff) return '<span style="color:#5f6368">no change</span>';
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  return `<span style="color:${good ? '#188038' : '#d93025'}">${diff > 0 ? '+' : ''}${diff}${suffix}</span>`;
}

export function buildReportEmail({ account, site, period, audit, previous, rankings, whiteLabel }) {
  const host = site.url.replace(/^https?:\/\//, '');
  const s = audit.score;
  const prevScore = previous?.score?.overall;
  const top = audit.issues.slice(0, 5).map((i) => `<li><b>${esc(i.title)}</b><br><span style="color:#5f6368">${esc(i.fix)}</span></li>`).join('');
  const prevIds = new Set((previous?.issues || []).map((i) => i.id));
  const fixed = previous ? previous.issues.filter((i) => !audit.issues.some((x) => x.id === i.id)) : [];
  const newIssues = previous ? audit.issues.filter((i) => !prevIds.has(i.id)) : [];

  let gsc = '';
  if (rankings) {
    const c = rankings.totals.current;
    const p = rankings.totals.previous;
    const kw = rankings.tracked
      .filter((k) => k.position != null)
      .slice(0, 15)
      .map((k) => `<tr><td style="padding:4px 8px">${esc(k.keyword)}</td><td style="padding:4px 8px;text-align:right">${k.position}</td><td style="padding:4px 8px;text-align:right">${k.change == null ? '' : delta(k.change, 0)}</td></tr>`)
      .join('');
    gsc = `<h3 style="margin:24px 0 8px">Google Search (last 28 days)</h3>
      <table style="width:100%;border-collapse:collapse"><tr>
        <td style="padding:8px;border:1px solid #e3e6ea"><b style="font-size:20px">${c.clicks}</b><br>clicks ${delta(c.clicks, p.clicks)}</td>
        <td style="padding:8px;border:1px solid #e3e6ea"><b style="font-size:20px">${c.impressions}</b><br>impressions ${delta(c.impressions, p.impressions)}</td>
        <td style="padding:8px;border:1px solid #e3e6ea"><b style="font-size:20px">${c.position ?? '–'}</b><br>avg. position ${delta(c.position, p.position, { lowerIsBetter: true })}</td>
      </tr></table>
      ${kw ? `<h4 style="margin:16px 0 4px">Your keywords</h4><table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th style="text-align:left;padding:4px 8px">Keyword</th><th style="text-align:right;padding:4px 8px">Position</th><th style="text-align:right;padding:4px 8px">Change (week)</th></tr>${kw}</table>` : ''}`;
  }

  const brand = whiteLabel && account.name ? esc(account.name) : 'Final Web Design';
  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#202124">
  <div style="max-width:640px;margin:0 auto;background:#fff;padding:28px">
    <p style="color:#5f6368;margin:0">${esc(monthName(period))} SEO report</p>
    <h2 style="margin:4px 0 16px">${esc(host)}</h2>
    <table style="width:100%"><tr>
      <td style="font-size:44px;font-weight:bold;width:120px">${s.overall}<span style="font-size:16px;color:#5f6368">/100</span></td>
      <td>Grade <b>${esc(s.grade)}</b> ${prevScore != null ? `· ${delta(s.overall, prevScore)} since last report` : ''}<br>
      ${audit.summary.pagesCrawled} pages scanned · ${audit.summary.critical} critical · ${audit.summary.warnings} warnings</td>
    </tr></table>
    ${previous ? `<p>${fixed.length} issue type(s) fixed and ${newIssues.length} new since last time.</p>` : ''}
    ${gsc}
    <h3 style="margin:24px 0 8px">Top things to fix</h3>
    <ol style="padding-left:20px">${top || '<li>No issues found. Great work.</li>'}</ol>
    <p style="margin:24px 0"><a href="${esc(config.dashboardUrl)}" style="background:#1a73e8;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">Open your full report</a></p>
    ${whiteLabel ? '' : '<p style="color:#5f6368;font-size:13px">Want us to fix these for you? Just reply to this email.</p>'}
    <p style="color:#9aa0a6;font-size:12px;margin-top:32px">${brand} · You get this email because you subscribe to SEO Audit.</p>
  </div></body></html>`;
}

/** Checks hourly; does the work on the 1st of each month (UTC) and retries failures that day. */
export function startScheduler() {
  if (!config.monthlyReports) return null;
  const tick = () => {
    const now = new Date();
    if (now.getUTCDate() <= 2) {
      try {
        const n = scheduleMonthlyReports(now);
        if (n) console.log(`monthly reports: started ${n}`);
      } catch (err) {
        console.error('monthly report scheduling failed', err);
      }
    }
  };
  setTimeout(tick, 30e3);
  return setInterval(tick, 3600e3);
}
