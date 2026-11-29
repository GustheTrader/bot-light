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

/** Profile, look and workspace, added after the first release: add the columns to an existing lite.db. */
{
  const cols = new Set((db.prepare('PRAGMA table_info(bots)').all() as any[]).map((c) => c.name));
  const want: [string, string][] = [
    ['label', 'TEXT'], ['about', 'TEXT'], ['instructions', 'TEXT'], ['avatar', 'TEXT'],
    ['workspace', "TEXT NOT NULL DEFAULT 'General'"],
    // How Codex / Claude Code sign in: 'subscription' (ChatGPT or Claude plan, OAuth) or 'api' (a pay-per-token key).
    ['auth', "TEXT NOT NULL DEFAULT 'subscription'"],
  ];
  for (const [name, type] of want) if (!cols.has(name)) db.exec(`ALTER TABLE bots ADD COLUMN ${name} ${type}`);
}

db.exec(`
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- kind 'every': run every every_minutes. kind 'daily': run at at_time (HH:MM, server local time).
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  kind TEXT NOT NULL,
  every_minutes INTEGER,
  at_time TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_status TEXT,
  created_at TEXT NOT NULL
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
  label: string | null;
  about: string | null;
  instructions: string | null;
  avatar: string | null;
  workspace: string;
  auth: 'subscription' | 'api';
}

export function botRow(id: string): BotRow | undefined {
  return db.prepare('SELECT * FROM bots WHERE id=?').get(id) as BotRow | undefined;
}
