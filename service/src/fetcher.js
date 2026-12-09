// HTTP fetching with manual redirects (each hop is checked), timeouts and size limits.
import { config } from './config.js';
import { Agent, fetch } from 'undici';
import { assertPublicHost, safeLookup } from './safety.js';

const agent = new Agent({ connect: { lookup: safeLookup }, connections: 16 });

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const hostChecks = new Map();

async function checkHost(hostname) {
  if (!hostChecks.has(hostname)) {
    const p = assertPublicHost(hostname);
    hostChecks.set(hostname, p);
    p.catch(() => {});
  }
  return hostChecks.get(hostname);
}

/**
 * Fetches a URL. Returns { url, finalUrl, status, headers, body, redirects, ms, error }.
 * Never throws for network problems: they come back in `error`.
 */
export async function fetchPage(url, { method = 'GET', readBody = true } = {}) {
  const started = Date.now();
  const redirects = [];
  let current = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      await checkHost(current.hostname);
    } catch (err) {
      return { url, finalUrl: current.href, status: 0, headers: {}, body: '', redirects, ms: Date.now() - started, error: err.message };
    }
    let res;
    try {
      res = await fetch(current, {
        dispatcher: agent,
        method,
        redirect: 'manual',
        headers: { 'user-agent': config.userAgent, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });
    } catch (err) {
      const reason = err.name === 'TimeoutError' ? 'Timed out' : err.cause?.code || err.message;
      return { url, finalUrl: current.href, status: 0, headers: {}, body: '', redirects, ms: Date.now() - started, error: reason };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      redirects.push({ from: current.href, to: res.headers.get('location'), status: res.status });
      await res.body?.cancel();
      current = new URL(res.headers.get('location'), current);
      if (!['http:', 'https:'].includes(current.protocol)) break;
      continue;
    }
    const headers = Object.fromEntries(res.headers);
    let body = '';
    if (readBody && method !== 'HEAD') body = await readLimited(res);
    else await res.body?.cancel();
    return { url, finalUrl: current.href, status: res.status, headers, body, redirects, ms: Date.now() - started, error: null };
  }
  return { url, finalUrl: current.href, status: 0, headers: {}, body: '', redirects, ms: Date.now() - started, error: 'Too many redirects' };
}

async function readLimited(res) {
  if (!res.body) return '';
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) break;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function clearHostCache() {
  hostChecks.clear();
}
