// Signed, expiring tokens (HMAC-SHA256). Used for WHMCS login links and dashboard sessions.
import crypto from 'node:crypto';
import { config } from './config.js';

const secret = () => config.sessionSecret || crypto.createHash('sha256').update(`session:${config.apiKey}`).digest('hex');
const b64 = (buf) => Buffer.from(buf).toString('base64url');

export function signToken(payload, ttlSeconds) {
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds, jti: crypto.randomUUID() }));
  const sig = b64(crypto.createHmac('sha256', secret()).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyToken(token, type) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const expected = b64(crypto.createHmac('sha256', secret()).update(body).digest());
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return null;
  }
  if (payload.typ !== type || payload.exp < Date.now() / 1000) return null;
  return payload;
}
