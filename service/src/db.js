// Storage on Node's built-in SQLite. Swap for Postgres later if needed.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

let db;

export function openDb(file = config.dbPath) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS audits (
      id TEXT PRIMARY KEY,
      site TEXT NOT NULL,
      email TEXT,
      ip TEXT,
      tier TEXT NOT NULL DEFAULT 'free',
      account_id TEXT,
      status TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      result TEXT,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS audits_site ON audits(site, created_at);
    CREATE INDEX IF NOT EXISTS audits_email ON audits(email, created_at);
    CREATE INDEX IF NOT EXISTS audits_ip ON audits(ip, created_at);
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      external_id TEXT UNIQUE,
      email TEXT NOT NULL,
      name TEXT,
      plan TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sites (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      url TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(account_id, url)
    );
    CREATE TABLE IF NOT EXISTS google_connections (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id),
      refresh_token TEXT NOT NULL,
      scope TEXT,
      connected_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS keywords (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL REFERENCES sites(id),
      keyword TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(site_id, keyword)
    );
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS report_runs (
      site_id TEXT NOT NULL,
      period TEXT NOT NULL,
      audit_id TEXT,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      sent_at TEXT,
      PRIMARY KEY (site_id, period)
    );
    CREATE TABLE IF NOT EXISTS used_tokens (
      jti TEXT PRIMARY KEY,
      exp INTEGER NOT NULL
    );
  `);
  migrate();
  return db;
}

const now = () => new Date().toISOString();

export function createAudit({ id, site, email, ip, tier = 'free', accountId = null }) {
  db.prepare('INSERT INTO audits (id, site, email, ip, tier, account_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, site, email, ip, tier, accountId, 'queued', now(),
  );
}

export function updateAudit(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE audits SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  db.prepare(sql).run(...keys.map((k) => fields[k]), id);
}

export function getAudit(id) {
  const row = db.prepare('SELECT * FROM audits WHERE id = ?').get(id);
  if (!row) return null;
  return { ...row, result: row.result ? JSON.parse(row.result) : null };
}

export function countRecent({ email, ip }, hours = 24) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  const q = (col, val) =>
    val ? db.prepare(`SELECT COUNT(*) AS n FROM audits WHERE tier = 'free' AND ${col} = ? AND created_at > ?`).get(val, since).n : 0;
  return { byEmail: q('email', email), byIp: q('ip', ip) };
}

export function findCached(site, hours) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  return db
    .prepare("SELECT id FROM audits WHERE site = ? AND tier = 'free' AND status = 'done' AND created_at > ? ORDER BY created_at DESC LIMIT 1")
    .get(site, since)?.id;
}

/** Audits left running when the service stopped are marked failed on startup. */
export function failInterrupted() {
  db.prepare("UPDATE audits SET status = 'failed', error = 'The audit was interrupted. Please try again.' WHERE status IN ('queued', 'running')").run();
}

function migrate() {
  const cols = db.prepare('PRAGMA table_info(audits)').all().map((c) => c.name);
  if (!cols.includes('site_id')) db.exec('ALTER TABLE audits ADD COLUMN site_id TEXT');
  if (!cols.includes('scheduled')) db.exec('ALTER TABLE audits ADD COLUMN scheduled INTEGER NOT NULL DEFAULT 0');
  const siteCols = db.prepare('PRAGMA table_info(sites)').all().map((c) => c.name);
  if (!siteCols.includes('gsc_property')) db.exec('ALTER TABLE sites ADD COLUMN gsc_property TEXT');
}

// ---- Accounts ----
const parseAccount = (row) => row || null;

export function upsertAccount({ id, externalId, email, name, plan, status = 'active' }) {
  const existing = externalId ? db.prepare('SELECT * FROM accounts WHERE external_id = ?').get(externalId) : null;
  if (existing) {
    db.prepare('UPDATE accounts SET email = ?, name = ?, plan = ?, status = ?, updated_at = ? WHERE id = ?').run(
      email, name ?? existing.name, plan, status, now(), existing.id,
    );
    return getAccount(existing.id);
  }
  db.prepare('INSERT INTO accounts (id, external_id, email, name, plan, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, externalId ?? null, email, name ?? null, plan, status, now(), now(),
  );
  return getAccount(id);
}

export const getAccount = (id) => parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
export const getAccountByExternal = (externalId) => parseAccount(db.prepare('SELECT * FROM accounts WHERE external_id = ?').get(externalId));

export function setAccountFields(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE accounts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => fields[k]), now(), id);
  return getAccount(id);
}

// ---- Sites ----
export const listSites = (accountId) => db.prepare('SELECT * FROM sites WHERE account_id = ? ORDER BY created_at').all(accountId);
export const getSite = (accountId, siteId) => db.prepare('SELECT * FROM sites WHERE account_id = ? AND id = ?').get(accountId, siteId);

export function addSite({ id, accountId, url }) {
  db.prepare('INSERT INTO sites (id, account_id, url, created_at) VALUES (?, ?, ?, ?)').run(id, accountId, url, now());
  return getSite(accountId, id);
}

export function removeSite(accountId, siteId) {
  if (!getSite(accountId, siteId)) return false;
  db.prepare('DELETE FROM keywords WHERE site_id = ?').run(siteId);
  return db.prepare('DELETE FROM sites WHERE account_id = ? AND id = ?').run(accountId, siteId).changes > 0;
}

// ---- Paid audits ----
export function createAccountAudit({ id, site, siteId, accountId, scheduled = false }) {
  db.prepare("INSERT INTO audits (id, site, site_id, tier, account_id, status, scheduled, created_at) VALUES (?, ?, ?, 'paid', ?, 'queued', ?, ?)").run(
    id, site, siteId, accountId, scheduled ? 1 : 0, now(),
  );
}

export function listAccountAudits(accountId, limit = 50) {
  return db
    .prepare('SELECT id, site, site_id, status, progress, error, created_at, finished_at, json_extract(result, \'$.score.overall\') AS score, json_extract(result, \'$.score.grade\') AS grade FROM audits WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(accountId, limit);
}

export function countAccountAuditsSince(accountId, sinceIso) {
  return db.prepare('SELECT COUNT(*) AS n FROM audits WHERE account_id = ? AND scheduled = 0 AND created_at >= ?').get(accountId, sinceIso).n;
}

export function hasRunningAudit(siteId) {
  return Boolean(db.prepare("SELECT 1 FROM audits WHERE site_id = ? AND status IN ('queued','running') LIMIT 1").get(siteId));
}

// ---- One-time tokens ----
export function useTokenOnce(jti, exp) {
  db.prepare('DELETE FROM used_tokens WHERE exp < ?').run(Math.floor(Date.now() / 1000));
  try {
    db.prepare('INSERT INTO used_tokens (jti, exp) VALUES (?, ?)').run(jti, exp);
    return true;
  } catch {
    return false;
  }
}

// ---- Google connections ----
export function saveGoogleConnection(accountId, refreshTokenEnc, scope) {
  db.prepare(
    'INSERT INTO google_connections (account_id, refresh_token, scope, connected_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET refresh_token = excluded.refresh_token, scope = excluded.scope, connected_at = excluded.connected_at',
  ).run(accountId, refreshTokenEnc, scope ?? null, now());
}
export const getGoogleConnection = (accountId) => db.prepare('SELECT * FROM google_connections WHERE account_id = ?').get(accountId) || null;
export function deleteGoogleConnection(accountId) {
  db.prepare('DELETE FROM google_connections WHERE account_id = ?').run(accountId);
  db.prepare('UPDATE sites SET gsc_property = NULL WHERE account_id = ?').run(accountId);
}
export function setSiteProperty(siteId, property) {
  db.prepare('UPDATE sites SET gsc_property = ? WHERE id = ?').run(property, siteId);
}

// ---- Keywords ----
export const listKeywords = (siteId) => db.prepare('SELECT * FROM keywords WHERE site_id = ? ORDER BY keyword').all(siteId);
export const countKeywordsForAccount = (accountId) =>
  db.prepare('SELECT COUNT(*) AS n FROM keywords k JOIN sites s ON s.id = k.site_id WHERE s.account_id = ?').get(accountId).n;
export function addKeyword({ id, siteId, keyword }) {
  const r = db.prepare('INSERT OR IGNORE INTO keywords (id, site_id, keyword, created_at) VALUES (?, ?, ?, ?)').run(id, siteId, keyword, now());
  return r.changes > 0;
}
export const removeKeyword = (siteId, keywordId) => db.prepare('DELETE FROM keywords WHERE site_id = ? AND id = ?').run(siteId, keywordId).changes > 0;

// ---- Simple cache ----
export function cacheGet(key) {
  const row = db.prepare('SELECT value, expires FROM cache WHERE key = ?').get(key);
  return row && row.expires > Date.now() ? JSON.parse(row.value) : null;
}
export function cacheSet(key, value, ttlMs) {
  db.prepare('INSERT OR REPLACE INTO cache (key, value, expires) VALUES (?, ?, ?)').run(key, JSON.stringify(value), Date.now() + ttlMs);
}
export function cacheDeletePrefix(prefix) {
  db.prepare('DELETE FROM cache WHERE key LIKE ?').run(`${prefix}%`);
}

// ---- Monthly reports ----
export function activeSitesForReports() {
  return db.prepare("SELECT s.*, a.email, a.name, a.plan FROM sites s JOIN accounts a ON a.id = s.account_id WHERE a.status = 'active'").all();
}
export const getReportRun = (siteId, period) => db.prepare('SELECT * FROM report_runs WHERE site_id = ? AND period = ?').get(siteId, period) || null;
export function setReportRun(siteId, period, fields) {
  db.prepare('INSERT OR IGNORE INTO report_runs (site_id, period, status) VALUES (?, ?, ?)').run(siteId, period, 'pending');
  const keys = Object.keys(fields);
  db.prepare(`UPDATE report_runs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE site_id = ? AND period = ?`).run(...keys.map((k) => fields[k]), siteId, period);
}
export function previousDoneAudit(siteId, beforeIso) {
  const row = db.prepare("SELECT * FROM audits WHERE site_id = ? AND status = 'done' AND created_at < ? ORDER BY created_at DESC LIMIT 1").get(siteId, beforeIso);
  return row ? { ...row, result: JSON.parse(row.result) } : null;
}
export const pendingReportRuns = () => db.prepare("SELECT * FROM report_runs WHERE status = 'pending'").all();
