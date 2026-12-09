// Breadth-first crawl of one site, same host only, respecting robots.txt.
import { fetchPage } from './fetcher.js';
import { analyzePage } from './analyzePage.js';
import { parseRobots, isAllowed } from './robots.js';
import { config } from './config.js';

const SKIP_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|gz|mp4|mp3|mov|avi|woff2?|ttf|css|js|xml|json|txt|docx?|xlsx?|pptx?)$/i;
const sameSite = (a, b) => a.replace(/^www\./, '') === b.replace(/^www\./, '');

export async function crawlSite(startUrl, { maxPages = config.freeMaxPages, onProgress } = {}) {
  const home = await fetchPage(startUrl.href);
  if (home.error || home.status >= 400) {
    const reason = home.error || `the server answered ${home.status}`;
    return { ok: false, error: `We could not load ${startUrl.hostname} (${reason}).`, home };
  }
  const origin = new URL(home.finalUrl);

  const robotsRes = await fetchPage(new URL('/robots.txt', origin).href);
  const robotsFound = robotsRes.status === 200 && !/<html/i.test(robotsRes.body.slice(0, 500));
  const robots = parseRobots(robotsFound ? robotsRes.body : '');

  const sitemapUrls = robots.sitemaps.length ? robots.sitemaps : [new URL('/sitemap.xml', origin).href];
  const sitemap = await readSitemaps(sitemapUrls, origin.hostname);

  const pages = [];
  const seen = new Set();
  const queue = [];
  const enqueue = (href, depth, from) => {
    let u;
    try {
      u = new URL(href);
    } catch {
      return;
    }
    u.hash = '';
    if (!sameSite(u.hostname, origin.hostname) || SKIP_EXT.test(u.pathname)) return;
    const key = u.href.replace(/\/$/, '');
    if (seen.has(key)) {
      if (from) inlinks.set(key, (inlinks.get(key) || 0) + 1);
      return;
    }
    seen.add(key);
    inlinks.set(key, from ? 1 : 0);
    queue.push({ url: u.href, depth });
  };
  const inlinks = new Map();

  enqueue(home.finalUrl, 0, null);
  for (const u of sitemap.urls.slice(0, maxPages * 2)) enqueue(u, 1, null);

  const pageFromFetch = (res, depth) => {
    const isHtml = /text\/html|application\/xhtml/i.test(res.headers['content-type'] || '');
    const page = { url: res.url, finalUrl: res.finalUrl, status: res.status, ms: res.ms, depth, redirects: res.redirects, error: res.error, isHtml };
    if (isHtml && res.status === 200) {
      page.seo = analyzePage(res.body, res.finalUrl, res.headers);
      page.bytes = Buffer.byteLength(res.body);
    }
    return page;
  };

  // The home page is already fetched.
  queue.shift();
  const homePage = pageFromFetch(home, 0);
  pages.push(homePage);
  homePage.seo?.internalLinks.forEach((h) => enqueue(h, 1, home.finalUrl));

  let blockedByRobots = 0;
  while (queue.length && pages.length < maxPages) {
    const batch = queue.splice(0, Math.min(config.crawlConcurrency, maxPages - pages.length));
    const results = await Promise.all(
      batch.map(async (item) => {
        const path = new URL(item.url).pathname + new URL(item.url).search;
        if (!isAllowed(robots, 'googlebot', path)) {
          blockedByRobots++;
          return null;
        }
        return pageFromFetch(await fetchPage(item.url), item.depth);
      }),
    );
    for (const page of results) {
      if (!page) continue;
      pages.push(page);
      page.seo?.internalLinks.forEach((h) => enqueue(h, page.depth + 1, page.url));
    }
    onProgress?.(pages.length, maxPages);
  }

  for (const p of pages) p.inlinks = inlinks.get(p.url.replace(/\/$/, '')) || 0;

  return {
    ok: true,
    origin: origin.origin,
    home,
    robots: { found: robotsFound, raw: robotsFound ? robotsRes.body.slice(0, 5000) : '', parsed: robots },
    sitemap,
    pages,
    blockedByRobots,
    discovered: seen.size,
  };
}

async function readSitemaps(urls, hostname, limit = 3) {
  const out = { found: false, checked: [], urls: [] };
  const todo = [...urls];
  let fetched = 0;
  while (todo.length && fetched < limit + 3) {
    const url = todo.shift();
    fetched++;
    const res = await fetchPage(url);
    out.checked.push({ url, status: res.status });
    if (res.status !== 200 || !/<(urlset|sitemapindex)/i.test(res.body)) continue;
    out.found = true;
    const locs = [...res.body.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1]);
    if (/<sitemapindex/i.test(res.body)) todo.push(...locs.slice(0, limit));
    else out.urls.push(...locs.filter((l) => { try { return sameSite(new URL(l).hostname, hostname); } catch { return false; } }));
  }
  out.urlCount = out.urls.length;
  return out;
}
