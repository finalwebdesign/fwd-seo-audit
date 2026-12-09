// Extracts on-page SEO facts from one HTML page.
import * as cheerio from 'cheerio';

export function analyzePage(html, pageUrl, headers = {}) {
  const $ = cheerio.load(html);
  const base = new URL($('base[href]').attr('href') || pageUrl, pageUrl);
  const text = (sel) => $(sel).first().text().replace(/\s+/g, ' ').trim();
  const attr = (sel, a) => ($(sel).first().attr(a) || '').trim();

  const robotsMeta = `${attr('meta[name="robots" i]', 'content')} ${headers['x-robots-tag'] || ''}`.toLowerCase();
  const canonicalRaw = attr('link[rel~="canonical" i]', 'href');
  let canonical = null;
  try {
    canonical = canonicalRaw ? new URL(canonicalRaw, base).href : null;
  } catch {
    canonical = null;
  }

  const links = [];
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href || /^(mailto|tel|javascript|data):/i.test(href) || href.startsWith('#')) return;
    try {
      const u = new URL(href, base);
      if (!['http:', 'https:'].includes(u.protocol)) return;
      u.hash = '';
      links.push({ href: u.href, nofollow: /nofollow/i.test($(el).attr('rel') || '') });
    } catch {
      /* ignore malformed */
    }
  });

  const images = $('img').toArray().map((el) => ({
    src: $(el).attr('src') || $(el).attr('data-src') || '',
    hasAlt: $(el).attr('alt') !== undefined,
    alt: ($(el).attr('alt') || '').trim(),
  }));

  const schemaTypes = new Set();
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const collect = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(collect);
        const t = node['@type'];
        if (t) [].concat(t).forEach((x) => schemaTypes.add(String(x)));
        if (node['@graph']) collect(node['@graph']);
      };
      collect(JSON.parse($(el).text()));
    } catch {
      schemaTypes.add('(invalid JSON-LD)');
    }
  });
  $('[itemtype]').each((_, el) => schemaTypes.add(String($(el).attr('itemtype')).split('/').pop()));

  const bodyText = $('body').clone().find('script,style,noscript,svg').remove().end().text().replace(/\s+/g, ' ').trim();

  const host = new URL(pageUrl).hostname.replace(/^www\./, '');
  const internal = links.filter((l) => new URL(l.href).hostname.replace(/^www\./, '') === host);

  return {
    title: text('head > title') || text('title'),
    metaDescription: attr('meta[name="description" i]', 'content'),
    h1: $('h1').toArray().map((el) => $(el).text().replace(/\s+/g, ' ').trim()),
    h2Count: $('h2').length,
    canonical,
    noindex: /noindex/.test(robotsMeta),
    nofollow: /nofollow/.test(robotsMeta),
    lang: attr('html', 'lang'),
    viewport: attr('meta[name="viewport" i]', 'content'),
    charset: Boolean($('meta[charset]').length || /charset=/i.test(attr('meta[http-equiv="content-type" i]', 'content'))),
    openGraph: { title: attr('meta[property="og:title"]', 'content'), image: attr('meta[property="og:image"]', 'content') },
    schemaTypes: [...schemaTypes],
    hreflang: $('link[rel="alternate"][hreflang]').length,
    wordCount: bodyText ? bodyText.split(' ').length : 0,
    images,
    links,
    internalLinks: [...new Set(internal.map((l) => l.href))],
    externalLinkCount: links.length - internal.length,
    mixedContent: pageUrl.startsWith('https:')
      ? $('img[src^="http:"],script[src^="http:"],link[rel="stylesheet"][href^="http:"],iframe[src^="http:"]').length
      : 0,
  };
}
