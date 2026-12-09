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
  return db.prepare('DELETE FROM sites WHERE account_id = ? AND id = ?').run(accountId, siteId).changes > 0;
}

// ---- Paid audits ----
export function createAccountAudit({ id, site, siteId, accountId }) {
  db.prepare("INSERT INTO audits (id, site, site_id, tier, account_id, status, created_at) VALUES (?, ?, ?, 'paid', ?, 'queued', ?)").run(
    id, site, siteId, accountId, now(),
  );
}

export function listAccountAudits(accountId, limit = 50) {
  return db
    .prepare('SELECT id, site, site_id, status, progress, error, created_at, finished_at, json_extract(result, \'$.score.overall\') AS score, json_extract(result, \'$.score.grade\') AS grade FROM audits WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(accountId, limit);
}

export function countAccountAuditsSince(accountId, sinceIso) {
  return db.prepare('SELECT COUNT(*) AS n FROM audits WHERE account_id = ? AND created_at >= ?').get(accountId, sinceIso).n;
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
