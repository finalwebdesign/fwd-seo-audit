// Runs one full audit: crawl, PageSpeed, checks, score.
import { crawlSite } from './crawler.js';
import { fetchPage } from './fetcher.js';
import { runPageSpeed } from './pagespeed.js';
import { runChecks } from './checks/index.js';
import { scoreAudit } from './score.js';
import { assertPublicHost } from './safety.js';

export async function runAudit(siteUrl, { maxPages, pagespeed = true, onProgress } = {}) {
  const started = Date.now();
  await assertPublicHost(siteUrl.hostname);
  const psiPromise = pagespeed ? runPageSpeed(siteUrl.href) : Promise.resolve(null);
  const crawl = await crawlSite(siteUrl, { maxPages, onProgress });
  if (!crawl.ok) {
    await psiPromise.catch(() => null);
    return { ok: false, error: crawl.error };
  }
  const httpUrl = new URL(crawl.origin);
  httpUrl.protocol = 'http:';
  const httpRes = await fetchPage(httpUrl.href, { readBody: false });
  crawl.httpCheck = { redirectsToHttps: httpRes.finalUrl.startsWith('https:') };

  const psi = await psiPromise;
  const { issues, passed } = runChecks(crawl, psi);
  const score = scoreAudit(issues, psi, crawl.pages.length);
  const home = crawl.pages[0];

  return {
    ok: true,
    site: crawl.origin,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    score,
    summary: {
      pagesCrawled: crawl.pages.length,
      pagesDiscovered: crawl.discovered,
      blockedByRobots: crawl.blockedByRobots,
      critical: issues.filter((i) => i.severity === 'critical').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
      notices: issues.filter((i) => i.severity === 'notice').length,
      sitemapUrls: crawl.sitemap.urlCount,
    },
    home: home.seo
      ? { title: home.seo.title, metaDescription: home.seo.metaDescription, h1: home.seo.h1, schemaTypes: home.seo.schemaTypes, wordCount: home.seo.wordCount }
      : null,
    pagespeed: psi,
    issues,
    passed,
    pages: crawl.pages.map((p) => ({
      url: p.finalUrl || p.url,
      status: p.status,
      ms: p.ms,
      title: p.seo?.title ?? null,
      words: p.seo?.wordCount ?? null,
      noindex: p.seo?.noindex ?? null,
    })),
  };
}
