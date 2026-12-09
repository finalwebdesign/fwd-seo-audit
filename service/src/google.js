// Google OAuth + Search Console API (read-only). Free; needs a Google Cloud OAuth client.
import { config } from './config.js';
import { encrypt, decrypt } from './crypto.js';
import * as db from './db.js';

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const accessTokens = new Map();

export const googleConfigured = () => Boolean(config.googleClientId && config.googleClientSecret && config.publicUrl);
export const redirectUri = () => `${config.publicUrl}/oauth/google/callback`;

export function authUrl(state) {
  const qs = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: GSC_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${config.googleAuthUrl}?${qs}`;
}

async function tokenRequest(params) {
  const res = await fetch(config.googleTokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.googleClientId, client_secret: config.googleClientSecret, ...params }),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error_description || json.error || `Google token error ${res.status}`);
    err.code = json.error;
    throw err;
  }
  return json;
}

/** Completes the OAuth flow and stores the refresh token (encrypted). */
export async function connect(accountId, code) {
  const tok = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  if (!tok.refresh_token) throw new Error('Google did not return offline access. Please try connecting again.');
  if (!String(tok.scope || '').includes('webmasters')) throw new Error('Search Console access was not granted.');
  db.saveGoogleConnection(accountId, encrypt(tok.refresh_token), tok.scope);
  accessTokens.set(accountId, { token: tok.access_token, exp: Date.now() + (tok.expires_in - 60) * 1000 });
  db.cacheDeletePrefix(`gsc:${accountId}:`);
}

export async function disconnect(accountId) {
  const conn = db.getGoogleConnection(accountId);
  db.deleteGoogleConnection(accountId);
  accessTokens.delete(accountId);
  db.cacheDeletePrefix(`gsc:${accountId}:`);
  if (conn) {
    // Best effort: revoke at Google too.
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decrypt(conn.refresh_token))}`, { method: 'POST' }).catch(() => {});
  }
}

async function accessToken(accountId) {
  const hit = accessTokens.get(accountId);
  if (hit && hit.exp > Date.now()) return hit.token;
  const conn = db.getGoogleConnection(accountId);
  if (!conn) throw new GoogleNotConnected();
  try {
    const tok = await tokenRequest({ grant_type: 'refresh_token', refresh_token: decrypt(conn.refresh_token) });
    accessTokens.set(accountId, { token: tok.access_token, exp: Date.now() + (tok.expires_in - 60) * 1000 });
    return tok.access_token;
  } catch (err) {
    if (err.code === 'invalid_grant') {
      // The user revoked access or the token expired: forget it so the dashboard asks to reconnect.
      db.deleteGoogleConnection(accountId);
      throw new GoogleNotConnected('Your Google connection expired. Please connect Search Console again.');
    }
    throw err;
  }
}

async function gapi(accountId, method, path, body) {
  const token = await accessToken(accountId);
  const res = await fetch(`${config.googleApiBase}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error?.message || `Search Console error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

export async function listProperties(accountId) {
  const json = await gapi(accountId, 'GET', '/webmasters/v3/sites');
  return (json.siteEntry || [])
    .filter((s) => s.permissionLevel !== 'siteUnverifiedUser')
    .map((s) => ({ property: s.siteUrl, permission: s.permissionLevel }));
}

export function searchAnalytics(accountId, property, body) {
  return gapi(accountId, 'POST', `/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, body);
}

/** Picks the Search Console property that matches a site, preferring a Domain property. */
export function matchProperty(siteUrl, properties) {
  const u = new URL(siteUrl);
  const bare = u.hostname.replace(/^www\./, '');
  const list = properties.map((p) => p.property);
  return (
    list.find((p) => p === `sc-domain:${bare}`) ||
    list.find((p) => p === `${u.origin}/`) ||
    list.find((p) => p.startsWith('http') && new URL(p).hostname.replace(/^www\./, '') === bare) ||
    null
  );
}

export class GoogleNotConnected extends Error {
  constructor(message = 'Connect Google Search Console to see your rankings.') {
    super(message);
    this.notConnected = true;
  }
}
