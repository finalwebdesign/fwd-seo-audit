// Fake Google OAuth + Search Console endpoints for tests.
import http from 'node:http';

export function startGoogleMock() {
  const calls = [];
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      calls.push({ method: req.method, url: req.url, body });
      const send = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.url === '/token') {
        const p = new URLSearchParams(body);
        if (p.get('grant_type') === 'authorization_code' && p.get('code') === 'good-code') {
          return send(200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, scope: 'https://www.googleapis.com/auth/webmasters.readonly' });
        }
        if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'rt-1') return send(200, { access_token: 'at-2', expires_in: 3600 });
        return send(400, { error: 'invalid_grant' });
      }
      if (req.headers.authorization?.startsWith('Bearer ') !== true) return send(401, { error: { message: 'no auth' } });
      if (req.url === '/webmasters/v3/sites') {
        return send(200, { siteEntry: [{ siteUrl: 'sc-domain:127.0.0.1', permissionLevel: 'siteOwner' }, { siteUrl: 'https://other.com/', permissionLevel: 'siteFullUser' }] });
      }
      if (req.url.includes('/searchAnalytics/query')) {
        const q = JSON.parse(body);
        const dims = q.dimensions || [];
        const today = new Date();
        const d = (n) => new Date(today - n * 864e5).toISOString().slice(0, 10);
        if (!dims.length) return send(200, { rows: [{ clicks: 120, impressions: 4000, ctr: 0.03, position: 14.2 }] });
        if (dims.join() === 'date') return send(200, { rows: [5, 4, 3].map((n) => ({ keys: [d(n)], clicks: 4, impressions: 100, ctr: 0.04, position: 12 })) });
        if (dims.join() === 'query') return send(200, { rows: [{ keys: ['web design miami'], clicks: 30, impressions: 900, ctr: 0.033, position: 6.4 }] });
        if (dims.join() === 'page') return send(200, { rows: [{ keys: ['https://127.0.0.1/'], clicks: 50, impressions: 1000, ctr: 0.05, position: 8 }] });
        if (dims.join() === 'query,date') {
          return send(200, {
            rows: [
              { keys: ['web design miami', d(4)], clicks: 2, impressions: 50, ctr: 0.04, position: 5 },
              { keys: ['web design miami', d(12)], clicks: 1, impressions: 50, ctr: 0.02, position: 9 },
            ],
          });
        }
      }
      send(404, { error: { message: 'not found' } });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, calls }));
  });
}
