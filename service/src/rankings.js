// Builds the rankings view for a site from Search Console data.
import { searchAnalytics } from './google.js';
import * as db from './db.js';

const DAY = 864e5;
// Search Console data is usually 2 to 3 days behind.
const LAG_DAYS = 3;
const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * DAY);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function range(endOffset, days) {
  return { startDate: iso(daysAgo(endOffset + days - 1)), endDate: iso(daysAgo(endOffset)) };
}

function round(n, d = 1) {
  return n == null ? null : Math.round(n * 10 ** d) / 10 ** d;
}

/** Impression-weighted average position across rows. */
function weightedPosition(rows) {
  const imp = rows.reduce((s, r) => s + r.impressions, 0);
  return imp ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / imp : null;
}

export async function getRankings(account, site, { fresh = false } = {}) {
  const keywords = db.listKeywords(site.id);
  const cacheKey = `gsc:${account.id}:${site.id}:${site.gsc_property}:${keywords.map((k) => k.keyword).join('|')}`;
  if (!fresh) {
    const hit = db.cacheGet(cacheKey);
    if (hit) return hit;
  }
  const prop = site.gsc_property;
  const cur = range(LAG_DAYS, 28);
  const prev = range(LAG_DAYS + 28, 28);
  const q = (body) => searchAnalytics(account.id, prop, { dataState: 'final', ...body }).then((r) => r.rows || []);

  const [daily, curTotals, prevTotals, curQueries, prevQueries, pages, kwRows] = await Promise.all([
    q({ ...range(LAG_DAYS, 90), dimensions: ['date'], rowLimit: 100 }),
    q({ ...cur }),
    q({ ...prev }),
    q({ ...cur, dimensions: ['query'], rowLimit: 50 }),
    q({ ...prev, dimensions: ['query'], rowLimit: 1000 }),
    q({ ...cur, dimensions: ['page'], rowLimit: 10 }),
    keywords.length
      ? q({
          ...range(LAG_DAYS, 90),
          dimensions: ['query', 'date'],
          rowLimit: 25000,
          dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'includingRegex', expression: `^(${keywords.map((k) => escapeRe(k.keyword.toLowerCase())).join('|')})$` }] }],
        })
      : Promise.resolve([]),
  ]);

  const totals = (rows) => {
    const r = rows[0] || { clicks: 0, impressions: 0, ctr: 0, position: null };
    return { clicks: r.clicks, impressions: r.impressions, ctr: round(r.ctr * 100), position: round(r.position) };
  };
  const prevPos = new Map(prevQueries.map((r) => [r.keys[0], r.position]));

  const tracked = keywords.map((k) => {
    const rows = kwRows.filter((r) => r.keys[0].toLowerCase() === k.keyword.toLowerCase());
    const since = (n) => iso(daysAgo(LAG_DAYS + n - 1));
    const last7 = rows.filter((r) => r.keys[1] >= since(7));
    const prior7 = rows.filter((r) => r.keys[1] >= since(14) && r.keys[1] < since(7));
    // Weekly points for a small trend line (oldest first).
    const weeks = [];
    for (let w = 12; w >= 0; w--) {
      const start = iso(daysAgo(LAG_DAYS + (w + 1) * 7 - 1));
      const end = iso(daysAgo(LAG_DAYS + w * 7));
      const inWeek = rows.filter((r) => r.keys[1] >= start && r.keys[1] <= end);
      weeks.push({ week: end, position: round(weightedPosition(inWeek)) });
    }
    const now = weightedPosition(last7);
    const before = weightedPosition(prior7);
    return {
      id: k.id,
      keyword: k.keyword,
      position: round(now),
      change: now != null && before != null ? round(before - now) : null,
      clicks: last7.reduce((s, r) => s + r.clicks, 0),
      impressions: last7.reduce((s, r) => s + r.impressions, 0),
      history: weeks,
    };
  });

  const result = {
    property: prop,
    period: cur,
    updatedAt: new Date().toISOString(),
    totals: { current: totals(curTotals), previous: totals(prevTotals) },
    daily: daily.map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: round(r.position) })),
    topQueries: curQueries.map((r) => ({
      query: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      position: round(r.position),
      change: prevPos.has(r.keys[0]) ? round(prevPos.get(r.keys[0]) - r.position) : null,
    })),
    topPages: pages.map((r) => ({ page: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: round(r.position) })),
    tracked,
  };
  db.cacheSet(cacheKey, result, 6 * 3600e3);
  return result;
}
