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
  `);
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
