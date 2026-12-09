// Google PageSpeed Insights (free API): lab scores plus real-user Core Web Vitals when available.
import { config } from './config.js';

const API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

export async function runPageSpeed(url, strategy = 'mobile') {
  const qs = new URLSearchParams({ url, strategy });
  for (const c of ['performance', 'seo', 'accessibility', 'best-practices']) qs.append('category', c);
  if (config.pagespeedKey) qs.set('key', config.pagespeedKey);
  try {
    const res = await fetch(`${API}?${qs}`, { signal: AbortSignal.timeout(90000) });
    const json = await res.json();
    if (!res.ok) return { ok: false, error: json?.error?.message || `PageSpeed answered ${res.status}` };
    return { ok: true, strategy, ...summarise(json) };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? 'PageSpeed timed out' : err.message };
  }
}

export function summarise(json) {
  const lh = json.lighthouseResult || {};
  const cat = (k) => (lh.categories?.[k]?.score == null ? null : Math.round(lh.categories[k].score * 100));
  const audit = (k) => lh.audits?.[k];
  const field = json.loadingExperience?.metrics || {};
  const fm = (k) => (field[k] ? { p75: field[k].percentile, rating: field[k].category } : null);
  const opportunities = Object.values(lh.audits || {})
    .filter((a) => a.details?.type === 'opportunity' && a.score !== null && a.score < 0.9 && a.details.overallSavingsMs > 100)
    .sort((a, b) => b.details.overallSavingsMs - a.details.overallSavingsMs)
    .slice(0, 6)
    .map((a) => ({ id: a.id, title: a.title, savingsMs: Math.round(a.details.overallSavingsMs) }));
  return {
    scores: { performance: cat('performance'), seo: cat('seo'), accessibility: cat('accessibility'), bestPractices: cat('best-practices') },
    lab: {
      lcp: audit('largest-contentful-paint')?.displayValue || null,
      cls: audit('cumulative-layout-shift')?.displayValue || null,
      tbt: audit('total-blocking-time')?.displayValue || null,
      fcp: audit('first-contentful-paint')?.displayValue || null,
      speedIndex: audit('speed-index')?.displayValue || null,
    },
    field: {
      lcp: fm('LARGEST_CONTENTFUL_PAINT_MS'),
      inp: fm('INTERACTION_TO_NEXT_PAINT'),
      cls: fm('CUMULATIVE_LAYOUT_SHIFT_SCORE'),
      overall: json.loadingExperience?.overall_category || null,
    },
    opportunities,
  };
}
