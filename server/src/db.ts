import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { env } from './env.js';

fs.mkdirSync(path.dirname(env.dbPath), { recursive: true });

export const db = new DatabaseSync(env.dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

export const now = () => new Date().toISOString();

/**
 * better-sqlite3's db.transaction(fn) for node:sqlite: returns a function that runs fn inside
 * BEGIN IMMEDIATE … COMMIT, rolling back if it throws. A call made while a transaction is already
 * open just runs inside it, so the bridge's nested transitions behave as one unit.
 */
export function tx<T>(fn: () => T): () => T {
  return () => {
    if (db.isTransaction) return fn();
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
}

db.exec(`
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  harness TEXT NOT NULL DEFAULT 'claude-code',
  model TEXT,
  effort TEXT,
  conversation TEXT NOT NULL,
  work_dir TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rows (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  conversation TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'message',
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS rows_by_bot ON rows(bot_id, seq);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  payload TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS policies (
  user_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  mode TEXT NOT NULL,
  PRIMARY KEY (user_id, tool)
);
`);

export interface BotRow {
  id: string;
  user_id: string;
  name: string;
  harness: string;
  model: string | null;
  effort: string | null;
  conversation: string;
  work_dir: string;
  created_at: string;
}

export function botRow(id: string): BotRow | undefined {
  return db.prepare('SELECT * FROM bots WHERE id=?').get(id) as BotRow | undefined;
}
