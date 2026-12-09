// AES-256-GCM for secrets at rest (Google refresh tokens).
import crypto from 'node:crypto';
import { config } from './config.js';

const key = () => crypto.createHash('sha256').update(`enc:${config.encryptionKey || config.sessionSecret || config.apiKey}`).digest();

export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

export function decrypt(blob) {
  const [iv, tag, data] = String(blob).split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}
