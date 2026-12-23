import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function openDb(dir) {
  mkdirSync(join(dir, 'files'), { recursive: true });
  const db = new DatabaseSync(join(dir, 'studio.db'));
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;
    CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, name TEXT NOT NULL, start_credits INTEGER NOT NULL, daily_jobs INTEGER, followups INTEGER, is_default INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, company TEXT NOT NULL, pass TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member', status TEXT NOT NULL DEFAULT 'pending', plan_id TEXT REFERENCES plans(id),
      credits INTEGER NOT NULL DEFAULT 0, granted INTEGER NOT NULL DEFAULT 0, credits_frozen INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_login INTEGER);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, root_id TEXT NOT NULL, parent_id TEXT, slug TEXT NOT NULL,
      title TEXT NOT NULL, payload TEXT NOT NULL, instruction TEXT, context_job TEXT, status TEXT NOT NULL, error TEXT, cost INTEGER NOT NULL, charged INTEGER NOT NULL DEFAULT 0,
      raw TEXT, assets TEXT, sources TEXT, starred INTEGER NOT NULL DEFAULT 0, tokens_in INTEGER, tokens_out INTEGER, created_at INTEGER NOT NULL, finished_at INTEGER);
    CREATE INDEX IF NOT EXISTS jobs_user ON jobs(user_id, created_at DESC); CREATE INDEX IF NOT EXISTS jobs_root ON jobs(root_id, created_at);
    CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, mime TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS credit_ops (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, op TEXT NOT NULL, amount INTEGER NOT NULL, balance INTEGER NOT NULL, reason TEXT, actor TEXT, job_id TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS announcements (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
  `);
  const stmts = new Map();
  const q = (sql) => { let s = stmts.get(sql); if (!s) stmts.set(sql, (s = db.prepare(sql))); return s; };
  const api = {
    get: (sql, ...p) => q(sql).get(...p), all: (sql, ...p) => q(sql).all(...p), run: (sql, ...p) => q(sql).run(...p),
    tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    close: () => { stmts.clear(); db.close(); },
    /** 點數異動的唯一入口：餘額與紀錄一定同時寫入。 */
    credit(userId, op, amount, { reason = '', actor = '系統', job = null } = {}) {
      const u = api.get('SELECT credits FROM users WHERE id = ?', userId);
      const balance = u.credits + amount;
      if (balance < 0) throw Object.assign(new Error('點數不足'), { status: 402, code: 'NO_CREDITS' });
      api.run('UPDATE users SET credits = ? WHERE id = ?', balance, userId);
      api.run('INSERT INTO credit_ops (user_id, op, amount, balance, reason, actor, job_id, created_at) VALUES (?,?,?,?,?,?,?,?)', userId, op, amount, balance, reason, actor, job, Date.now());
      return balance;
    },
  };
  if (!api.get('SELECT 1 FROM plans')) {
    api.run('INSERT INTO plans VALUES (?,?,?,?,?,?)', randomUUID(), '體驗方案', 100, 10, 5, 1);
    api.run('INSERT INTO plans VALUES (?,?,?,?,?,?)', randomUUID(), '輔導廠商', 500, 30, 10, 0);
    api.run('INSERT INTO plans VALUES (?,?,?,?,?,?)', randomUUID(), '內部同仁', 2000, null, null, 0);
  }
  return api;
}
