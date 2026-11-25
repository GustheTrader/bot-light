import crypto from 'node:crypto';
import { db, now } from '../db.js';

/**
 * An approval the way the harness asks for one: a row in `approvals`, a promise that settles when
 * the user answers it in the UI, and a standing "always allow" remembered in `policies` by key.
 */

type Decision = 'allow' | 'always' | 'deny';
const waiters = new Map<string, (d: Decision) => void>();

const APPROVAL_WAIT_MS = 25 * 60_000;

export async function requestApproval(
  owner: { userId: string; botId: string },
  ask: { key: string; title: string },
  payload: unknown,
  _unused?: unknown,
): Promise<Decision> {
  const id = crypto.randomUUID();
  db.prepare(
    'INSERT INTO approvals (id,user_id,bot_id,key,title,payload,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
  ).run(id, owner.userId, owner.botId, ask.key, ask.title, JSON.stringify(payload ?? null), 'pending', now());

  return new Promise<Decision>((resolve) => {
    const finish = (d: Decision) => {
      waiters.delete(id);
      resolve(d);
    };
    waiters.set(id, finish);
    const timer = setTimeout(() => {
      db.prepare("UPDATE approvals SET status='expired', decided_at=? WHERE id=? AND status='pending'").run(now(), id);
      finish('deny');
    }, APPROVAL_WAIT_MS);
    timer.unref?.();
  });
}

export function pendingApproval(botId: string) {
  return db.prepare("SELECT * FROM approvals WHERE bot_id=? AND status='pending' ORDER BY created_at").get(botId);
}

export function decideApproval(id: string, decision: Decision): boolean {
  const row = db.prepare("SELECT * FROM approvals WHERE id=? AND status='pending'").get(id) as
    | { user_id: string; key: string }
    | undefined;
  if (!row) return false;
  db.prepare('UPDATE approvals SET status=?, decided_at=? WHERE id=?').run(decision, now(), id);
  if (decision === 'always') {
    db.prepare(
      "INSERT INTO policies (user_id,tool,mode) VALUES (?,?,?) ON CONFLICT(user_id,tool) DO UPDATE SET mode=excluded.mode",
    ).run(row.user_id, row.key, 'always_allow');
  }
  waiters.get(id)?.(decision === 'allow' || decision === 'always' ? 'allow' : 'deny');
  return true;
}
