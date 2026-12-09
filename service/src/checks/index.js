// Turns crawl + PageSpeed data into a list of issues and passed checks.
import { blocksGooglebot } from '../robots.js';

export const CATEGORIES = {
  indexing: 'Crawling & Indexing',
  onpage: 'On-Page SEO',
  content: 'Content Quality',
  speed: 'Site Speed & Core Web Vitals',
  technical: 'Structured Data, Mobile & Security',
  links: 'Links',
};

const FIX = {
  noindexHome: 'Remove the "noindex" robots tag from the home page so Google can index it.',
  robotsBlock: 'Edit robots.txt so it no longer disallows "/" for Googlebot.',
  noRobots: 'Add a robots.txt file at the site root that points to your XML sitemap.',
  noSitemap: 'Create an XML sitemap (most SEO plugins do this) and submit it in Google Search Console.',
  https: 'Install an SSL certificate and redirect all http:// traffic to https://.',
  httpRedirect: 'Add a permanent (301) redirect from http:// to https:// for every page.',
  missingTitle: 'Give every page a unique title tag that describes it and includes its main keyword.',
  titleLength: 'Keep title tags between about 30 and 60 characters so they show fully in Google.',
  dupTitle: 'Rewrite duplicate titles so each page has its own.',
  missingDesc: 'Write a meta description of 70 to 160 characters for each page to improve click-through from Google.',
  descLength: 'Keep meta descriptions between about 70 and 160 characters.',
  dupDesc: 'Rewrite duplicate meta descriptions so each page has its own.',
  noH1: 'Add one H1 heading per page that states the page topic.',
  multiH1: 'Use a single H1 per page and turn the others into H2 or H3 headings.',
  alt: 'Add short, descriptive alt text to images. It helps image search and accessibility.',
  thin: 'Expand thin pages with useful content (usually 300+ words), or merge or noindex them.',
  canonical: 'Add a self-referencing canonical tag to each indexable page.',
  canonicalOther: 'Check these canonicals. They point to a different URL, which tells Google not to index this one.',
  viewport: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> for mobile.',
  lang: 'Set the page language, for example <html lang="en">.',
  schema: 'Add structured data (JSON-LD), such as Organization or LocalBusiness on the home page.',
  invalidSchema: 'Fix the invalid JSON-LD so Google can read your structured data.',
  og: 'Add Open Graph title and image tags so links look good when shared on social media.',
  mixed: 'Load all images, scripts and styles over https:// to avoid mixed-content warnings.',
  broken: 'Fix or remove links that point to pages returning errors.',
  redirectChain: 'Link directly to the final URL instead of going through several redirects.',
  slowServer: 'Improve server response time with caching, better hosting or a CDN.',
  orphan: 'Link to these pages from other pages so visitors and Google can find them.',
  perf: 'Work through the PageSpeed opportunities below, starting with the largest savings.',
  cwv: 'Real visitors are having a slow experience. Focus on the failing Core Web Vitals.',
  noindexPages: 'Check that these pages are meant to be hidden from Google.',
};

export function runChecks(crawl, psi) {
  const issues = [];
  const passed = [];
  const html = crawl.pages.filter((p) => p.seo);
  const indexable = html.filter((p) => !p.seo.noindex);
  const home = crawl.pages[0];
  const add = (category, severity, id, title, pages = [], detail = '') =>
    issues.push({ id, category, severity, title, detail, pages: pages.slice(0, 50), count: pages.length, fix: FIX[id] || '' });
  const pass = (category, title) => passed.push({ category, title });
  const urls = (list) => list.map((p) => p.finalUrl || p.url);

  // Crawling & indexing
  if (home.seo?.noindex) add('indexing', 'critical', 'noindexHome', 'Home page is set to noindex', [home.finalUrl]);
  else pass('indexing', 'Home page can be indexed');
  if (crawl.robots.found && blocksGooglebot(crawl.robots.parsed)) add('indexing', 'critical', 'robotsBlock', 'robots.txt blocks Google from the whole site');
  if (!crawl.robots.found) add('indexing', 'warning', 'noRobots', 'No robots.txt file found');
  else pass('indexing', 'robots.txt found');
  if (!crawl.sitemap.found) add('indexing', 'warning', 'noSitemap', 'No XML sitemap found');
  else pass('indexing', `XML sitemap found (${crawl.sitemap.urlCount} URLs)`);
  const noindexOthers = html.slice(1).filter((p) => p.seo.noindex);
  if (noindexOthers.length) add('indexing', 'notice', 'noindexPages', `${noindexOthers.length} page(s) are set to noindex`, urls(noindexOthers));
  const noCanon = indexable.filter((p) => !p.seo.canonical);
  if (noCanon.length) add('indexing', 'notice', 'canonical', `${noCanon.length} page(s) have no canonical tag`, urls(noCanon));
  else if (indexable.length) pass('indexing', 'Canonical tags present');
  const canonOther = indexable.filter((p) => p.seo.canonical && strip(p.seo.canonical) !== strip(p.finalUrl));
  if (canonOther.length) add('indexing', 'warning', 'canonicalOther', `${canonOther.length} page(s) point their canonical to a different URL`, urls(canonOther));

  // Security
  const finalHome = new URL(home.finalUrl);
  if (finalHome.protocol !== 'https:') add('technical', 'critical', 'https', 'The site does not use HTTPS');
  else pass('technical', 'Site uses HTTPS');
  if (crawl.httpCheck && finalHome.protocol === 'https:' && !crawl.httpCheck.redirectsToHttps) {
    add('technical', 'warning', 'httpRedirect', 'http:// version does not redirect to https://');
  }
  const mixed = html.filter((p) => p.seo.mixedContent > 0);
  if (mixed.length) add('technical', 'warning', 'mixed', `${mixed.length} page(s) load insecure (http://) files`, urls(mixed));

  // On-page
  const noTitle = indexable.filter((p) => !p.seo.title);
  if (noTitle.length) add('onpage', 'critical', 'missingTitle', `${noTitle.length} page(s) are missing a title tag`, urls(noTitle));
  const badTitle = indexable.filter((p) => p.seo.title && (p.seo.title.length < 30 || p.seo.title.length > 60));
  if (badTitle.length) add('onpage', 'notice', 'titleLength', `${badTitle.length} title(s) are too short or too long`, urls(badTitle));
  const dupT = duplicates(indexable, (p) => p.seo.title);
  if (dupT.length) add('onpage', 'warning', 'dupTitle', `${dupT.length} page(s) share a title with another page`, urls(dupT));
  if (!noTitle.length && !dupT.length && indexable.length) pass('onpage', 'Every page has a unique title');

  const noDesc = indexable.filter((p) => !p.seo.metaDescription);
  if (noDesc.length) add('onpage', 'warning', 'missingDesc', `${noDesc.length} page(s) are missing a meta description`, urls(noDesc));
  const badDesc = indexable.filter((p) => p.seo.metaDescription && (p.seo.metaDescription.length < 70 || p.seo.metaDescription.length > 160));
  if (badDesc.length) add('onpage', 'notice', 'descLength', `${badDesc.length} meta description(s) are too short or too long`, urls(badDesc));
  const dupD = duplicates(indexable, (p) => p.seo.metaDescription);
  if (dupD.length) add('onpage', 'warning', 'dupDesc', `${dupD.length} page(s) share a meta description`, urls(dupD));
  if (!noDesc.length && !dupD.length && indexable.length) pass('onpage', 'Every page has a unique meta description');

  const noH1 = indexable.filter((p) => p.seo.h1.length === 0);
  if (noH1.length) add('onpage', 'warning', 'noH1', `${noH1.length} page(s) have no H1 heading`, urls(noH1));
  const multiH1 = indexable.filter((p) => p.seo.h1.length > 1);
  if (multiH1.length) add('onpage', 'notice', 'multiH1', `${multiH1.length} page(s) have more than one H1`, urls(multiH1));
  if (!noH1.length && !multiH1.length && indexable.length) pass('onpage', 'Each page has one H1 heading');

  const imgs = html.flatMap((p) => p.seo.images.map((i) => ({ ...i, page: p.finalUrl })));
  const noAlt = imgs.filter((i) => !i.hasAlt);
  if (noAlt.length) add('onpage', noAlt.length / imgs.length > 0.3 ? 'warning' : 'notice', 'alt', `${noAlt.length} of ${imgs.length} images have no alt text`, [...new Set(noAlt.map((i) => i.page))]);
  else if (imgs.length) pass('onpage', 'All images have alt text');

  // Content
  const thin = indexable.filter((p) => p.seo.wordCount < 300);
  if (thin.length) add('content', thin.length / Math.max(1, indexable.length) > 0.3 ? 'warning' : 'notice', 'thin', `${thin.length} page(s) have under 300 words`, urls(thin));
  else if (indexable.length) pass('content', 'Pages have substantial content');

  // Technical: mobile, schema, social
  if (!home.seo?.viewport) add('technical', 'critical', 'viewport', 'Home page has no mobile viewport tag');
  else pass('technical', 'Mobile viewport tag present');
  if (home.seo && !home.seo.lang) add('technical', 'notice', 'lang', 'Page language is not set');
  const schemaPages = html.filter((p) => p.seo.schemaTypes.length && !p.seo.schemaTypes.includes('(invalid JSON-LD)'));
  if (!schemaPages.length) add('technical', 'warning', 'schema', 'No structured data (schema markup) found');
  else pass('technical', `Structured data found: ${[...new Set(schemaPages.flatMap((p) => p.seo.schemaTypes))].slice(0, 6).join(', ')}`);
  const badSchema = html.filter((p) => p.seo.schemaTypes.includes('(invalid JSON-LD)'));
  if (badSchema.length) add('technical', 'warning', 'invalidSchema', `${badSchema.length} page(s) have invalid JSON-LD`, urls(badSchema));
  if (home.seo && (!home.seo.openGraph.title || !home.seo.openGraph.image)) add('technical', 'notice', 'og', 'Home page is missing Open Graph tags');

  // Links
  const broken = crawl.pages.filter((p) => p.status >= 400 || (p.status === 0 && p.error));
  if (broken.length) add('links', 'critical', 'broken', `${broken.length} broken internal link target(s)`, urls(broken), broken.slice(0, 5).map((p) => `${p.url} (${p.status || p.error})`).join('; '));
  else pass('links', 'No broken internal links found');
  const chains = crawl.pages.filter((p) => p.redirects.length > 1);
  if (chains.length) add('links', 'notice', 'redirectChain', `${chains.length} URL(s) go through redirect chains`, urls(chains));
  const orphans = indexable.filter((p) => p.depth > 0 && p.inlinks === 0);
  if (orphans.length) add('links', 'notice', 'orphan', `${orphans.length} page(s) in the sitemap have no internal links pointing to them`, urls(orphans));

  // Speed
  const slow = crawl.pages.filter((p) => p.status === 200 && p.ms > 1500);
  if (slow.length) add('speed', slow.length / crawl.pages.length > 0.3 ? 'warning' : 'notice', 'slowServer', `${slow.length} page(s) took over 1.5 seconds to respond`, urls(slow));
  if (psi?.ok) {
    const perf = psi.scores.performance;
    if (perf !== null && perf < 50) add('speed', 'critical', 'perf', `Mobile performance score is ${perf}/100`);
    else if (perf !== null && perf < 90) add('speed', 'warning', 'perf', `Mobile performance score is ${perf}/100`);
    else if (perf !== null) pass('speed', `Mobile performance score is ${perf}/100`);
    if (psi.field.overall === 'SLOW') add('speed', 'critical', 'cwv', 'Real-visitor Core Web Vitals are failing');
    else if (psi.field.overall === 'AVERAGE') add('speed', 'warning', 'cwv', 'Real-visitor Core Web Vitals need improvement');
    else if (psi.field.overall === 'FAST') pass('speed', 'Real-visitor Core Web Vitals pass');
  }

  return { issues: sortIssues(issues), passed };
}

const SEV = { critical: 0, warning: 1, notice: 2 };
const sortIssues = (list) => list.sort((a, b) => SEV[a.severity] - SEV[b.severity] || b.count - a.count);
const strip = (u) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

function duplicates(pages, key) {
  const groups = new Map();
  for (const p of pages) {
    const k = (key(p) || '').trim().toLowerCase();
    if (!k) continue;
    groups.set(k, [...(groups.get(k) || []), p]);
  }
  return [...groups.values()].filter((g) => g.length > 1).flat();
}
