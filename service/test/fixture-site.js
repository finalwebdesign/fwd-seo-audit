// A tiny local website with known SEO problems, for tests.
import http from 'node:http';

const page = ({ title, desc, h1 = ['Heading'], body = 'word '.repeat(400), links = [], extraHead = '' }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${title ? `<title>${title}</title>` : ''}${desc ? `<meta name="description" content="${desc}">` : ''}${extraHead}</head>
<body>${h1.map((h) => `<h1>${h}</h1>`).join('')}<p>${body}</p>${links.map((l) => `<a href="${l}">link</a>`).join('')}
<img src="/a.png"><img src="/b.png" alt="B"></body></html>`;

const routes = {
  '/': () => page({
    title: 'Fixture Home Page for Testing SEO Audits',
    desc: 'A fixture home page used to test the Final Web Design SEO audit service end to end.',
    links: ['/about', '/services', '/missing', '/old', 'https://example.org/'],
    extraHead: '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"X"}</script>',
  }),
  '/about': () => page({ title: 'About', h1: [], body: 'short page', links: ['/'] }),
  '/services': () => page({ title: 'About', desc: '', h1: ['One', 'Two'], links: ['/'] }),
  '/hidden': () => page({ title: 'Hidden page', extraHead: '<meta name="robots" content="noindex">' }),
  '/private/secret': () => page({ title: 'Secret' }),
  '/robots.txt': () => 'User-agent: *\nDisallow: /private/\nSitemap: SITEMAP',
  '/sitemap.xml': () => '<?xml version="1.0"?><urlset><url><loc>BASE/</loc></url><url><loc>BASE/hidden</loc></url><url><loc>BASE/private/secret</loc></url></urlset>',
};

export function startFixture() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const base = `http://${req.headers.host}`;
      if (req.url === '/old') {
        res.writeHead(301, { location: '/old2' });
        return res.end();
      }
      if (req.url === '/old2') {
        res.writeHead(301, { location: '/about' });
        return res.end();
      }
      const route = routes[req.url];
      if (!route) {
        res.writeHead(404, { 'content-type': 'text/html' });
        return res.end('<h1>Not found</h1>');
      }
      const type = req.url.endsWith('.txt') ? 'text/plain' : req.url.endsWith('.xml') ? 'application/xml' : 'text/html; charset=utf-8';
      res.writeHead(200, { 'content-type': type });
      res.end(route().replaceAll('BASE', base).replace('SITEMAP', `${base}/sitemap.xml`));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}
