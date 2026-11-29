import { Hono } from 'hono';
import crypto from 'node:crypto';
import { db, now, botRow, type BotRow } from './db.js';

/**
 * A bot's settings window: look, profile, skills, memories, routines. Ported in shape from Bot HQ's
 * BotSettingsModal. Lite has no learning loop or Hermes skills, so skills and memories here are
 * written by you and handed to the harness as part of the bot's standing instructions.
 */

/** Same groups and order as Bot HQ's portraits.ts, so `preset:N` means the same face in both apps. */
export const PORTRAIT_GROUPS = [
  { name: 'Original', names: ['Chief', 'Neon', 'Signal', 'Recon', 'Archive', 'Operations'] },
  { name: 'Cyberpunk', names: ['Chrome Investigator', 'Crimson Samurai', 'Violet Oracle', 'Volt Mechanic', 'Emerald Strategist'] },
  { name: 'Anime', names: ['Silver Samurai', 'Tokyo Detective', 'Neon Hacker', 'Scarlet Pilot', 'Shrine Guardian', 'Arcane Scientist', 'Racing Engineer', 'Street Ninja', 'Lunar Swordswoman', 'Android Composer', 'Fox Scout', 'Indigo Strategist'] },
  { name: 'Crypto punks', names: ['Cyan Visor', 'Magenta Mohawk', 'Green Lens', 'Orange Bot', 'Violet Alien', 'Gold Monocle', 'Jade Punk', 'Pink Optic', 'Purple Pilot', 'Chrome Skull', 'Cobalt Samurai', 'Lime Archivist'] },
];
const PORTRAIT_COUNT = PORTRAIT_GROUPS.reduce((n, g) => n + g.names.length, 0);
export const isPortrait = (v: unknown): v is string =>
  typeof v === 'string' && /^preset:(0|[1-9]\d*)$/.test(v) && Number(v.slice(7)) < PORTRAIT_COUNT;

// ---- what the harness is told ----

const clip = (s: string | null | undefined, n: number) => (s ?? '').trim().slice(0, n);

/** The bot's own part of its standing instructions: who it is, how to work, its skills and memories. */
export function profileText(bot: BotRow): string {
  const parts: string[] = [];
  const who = [bot.name, bot.label ? `(${bot.label})` : ''].filter(Boolean).join(' ');
  parts.push(`Your name is ${who}.${bot.workspace && bot.workspace !== 'General' ? ` You work in the "${bot.workspace}" workspace.` : ''}`);
  if (bot.about?.trim()) parts.push(`About you: ${clip(bot.about, 1000)}`);
  if (bot.instructions?.trim()) parts.push(`Instructions from your owner, always follow them:\n${clip(bot.instructions, 8000)}`);
  const skills = db.prepare('SELECT name,description,body FROM skills WHERE bot_id=? ORDER BY created_at').all(bot.id) as any[];
  if (skills.length) {
    parts.push(
      'Skills: when a request matches one, follow its steps.\n' +
        skills.map((s) => `## ${s.name}${s.description ? ` (use when: ${s.description})` : ''}\n${clip(s.body, 4000)}`).join('\n\n'),
    );
  }
  const memories = db.prepare('SELECT text FROM memories WHERE bot_id=? ORDER BY created_at').all(bot.id) as any[];
  if (memories.length) parts.push('Things to remember:\n' + memories.map((m) => `- ${clip(m.text, 500)}`).join('\n'));
  return parts.join('\n\n');
}

/**
 * A harness reads standing instructions once, at the start of a session. When a bot's settings
 * change mid-conversation, the next turn carries the new version in front of the message instead,
 * so nobody has to start a new chat for an edit to count.
 */
const changed = new Set<string>();
export const markProfileChanged = (botId: string) => changed.add(botId);
export function takeProfileChange(botId: string): boolean {
  return changed.delete(botId);
}

// ---- routines ----

function nextRun(r: { kind: string; every_minutes: number | null; at_time: string | null }, from = Date.now()): number | null {
  if (r.kind === 'every' && r.every_minutes && r.every_minutes >= 5) return from + r.every_minutes * 60_000;
  if (r.kind === 'daily' && r.at_time && /^\d{2}:\d{2}$/.test(r.at_time)) {
    const [h, m] = r.at_time.split(':').map(Number);
    const d = new Date(from);
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= from) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
}

type RunRoutine = (botId: string, text: string) => Promise<void>;
let runRoutineTurn: RunRoutine | null = null;

async function fire(r: any) {
  // A paused routine run by hand stays paused.
  db.prepare('UPDATE routines SET last_run_at=?, last_status=?, next_run_at=? WHERE id=?').run(Date.now(), 'running', r.enabled ? nextRun(r) : null, r.id);
  try {
    await runRoutineTurn!(r.bot_id, `[Routine "${r.name}" is running now. Do this:]\n${r.prompt}`);
    db.prepare('UPDATE routines SET last_status=? WHERE id=?').run('done', r.id);
  } catch (e) {
    db.prepare('UPDATE routines SET last_status=? WHERE id=?').run(`failed: ${(e as Error).message.slice(0, 200)}`, r.id);
  }
}

/** Check every 30 s for routines that are due. A routine missed while the server was off runs once, then resumes its schedule. */
export function startRoutines(run: RunRoutine) {
  runRoutineTurn = run;
  const tick = () => {
    const due = db.prepare('SELECT * FROM routines WHERE enabled=1 AND next_run_at IS NOT NULL AND next_run_at<=?').all(Date.now()) as any[];
    for (const r of due) void fire(r);
  };
  setInterval(tick, 30_000).unref();
  tick();
}

// ---- routes (mounted behind the app's token check) ----

export const profileApi = new Hono();
const id = (prefix: string) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

profileApi.get('/portraits', (c) => {
  let n = 0;
  return c.json({ groups: PORTRAIT_GROUPS.map((g) => ({ name: g.name, portraits: g.names.map((name) => ({ id: `preset:${n}`, name, src: `/portraits/${n++}.webp` })) })) });
});

profileApi.get('/bots/:id/profile', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  return c.json({
    bot,
    skills: db.prepare('SELECT id,name,description,body,created_at FROM skills WHERE bot_id=? ORDER BY created_at').all(bot.id),
    memories: db.prepare('SELECT id,text,created_at FROM memories WHERE bot_id=? ORDER BY created_at DESC').all(bot.id),
    routines: db.prepare('SELECT * FROM routines WHERE bot_id=? ORDER BY created_at').all(bot.id),
    workspaces: (db.prepare('SELECT DISTINCT workspace FROM bots ORDER BY workspace').all() as any[]).map((r) => r.workspace),
  });
});

profileApi.post('/bots/:id/skills', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const name = str(b.name, 80);
  const body = str(b.body, 8000);
  if (!name || !body) return c.json({ error: 'a skill needs a name and steps' }, 400);
  const sid = id('skill');
  db.prepare('INSERT INTO skills (id,bot_id,name,description,body,created_at) VALUES (?,?,?,?,?,?)').run(sid, bot.id, name, str(b.description, 300) || null, body, now());
  markProfileChanged(bot.id);
  return c.json({ id: sid }, 201);
});

profileApi.patch('/skills/:id', async (c) => {
  const s = db.prepare('SELECT * FROM skills WHERE id=?').get(c.req.param('id')) as any;
  if (!s) return c.json({ error: 'no such skill' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const name = b.name !== undefined ? str(b.name, 80) : s.name;
  const body = b.body !== undefined ? str(b.body, 8000) : s.body;
  if (!name || !body) return c.json({ error: 'a skill needs a name and steps' }, 400);
  const description = b.description !== undefined ? str(b.description, 300) || null : s.description;
  db.prepare('UPDATE skills SET name=?, description=?, body=? WHERE id=?').run(name, description, body, s.id);
  markProfileChanged(s.bot_id);
  return c.json({ ok: true });
});

profileApi.delete('/skills/:id', (c) => {
  const s = db.prepare('SELECT bot_id FROM skills WHERE id=?').get(c.req.param('id')) as any;
  if (!s) return c.json({ error: 'no such skill' }, 404);
  db.prepare('DELETE FROM skills WHERE id=?').run(c.req.param('id'));
  markProfileChanged(s.bot_id);
  return c.json({ ok: true });
});

profileApi.post('/bots/:id/memories', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const text = str(b.text, 500);
  if (!text) return c.json({ error: 'write something to remember' }, 400);
  const mid = id('mem');
  db.prepare('INSERT INTO memories (id,bot_id,text,created_at) VALUES (?,?,?,?)').run(mid, bot.id, text, now());
  markProfileChanged(bot.id);
  return c.json({ id: mid }, 201);
});

profileApi.delete('/memories/:id', (c) => {
  const m = db.prepare('SELECT bot_id FROM memories WHERE id=?').get(c.req.param('id')) as any;
  if (!m) return c.json({ error: 'no such memory' }, 404);
  db.prepare('DELETE FROM memories WHERE id=?').run(c.req.param('id'));
  markProfileChanged(m.bot_id);
  return c.json({ ok: true });
});

function readSchedule(b: any): { kind: string; every_minutes: number | null; at_time: string | null } | string {
  if (b.kind === 'every') {
    const m = Math.round(Number(b.every_minutes));
    if (!Number.isFinite(m) || m < 5 || m > 10080) return 'pick every 5 minutes to every 7 days';
    return { kind: 'every', every_minutes: m, at_time: null };
  }
  if (b.kind === 'daily') {
    if (typeof b.at_time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.at_time)) return 'pick a time like 08:00';
    return { kind: 'daily', every_minutes: null, at_time: b.at_time };
  }
  return 'pick a schedule';
}

profileApi.post('/bots/:id/routines', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const b = await c.req.json().catch(() => ({}));
  const name = str(b.name, 80);
  const prompt = str(b.prompt, 4000);
  if (!name || !prompt) return c.json({ error: 'a routine needs a name and what to do' }, 400);
  const sched = readSchedule(b);
  if (typeof sched === 'string') return c.json({ error: sched }, 400);
  const rid = id('rt');
  db.prepare('INSERT INTO routines (id,bot_id,name,prompt,kind,every_minutes,at_time,enabled,next_run_at,created_at) VALUES (?,?,?,?,?,?,?,1,?,?)')
    .run(rid, bot.id, name, prompt, sched.kind, sched.every_minutes, sched.at_time, nextRun(sched), now());
  return c.json({ id: rid }, 201);
});

profileApi.patch('/routines/:id', async (c) => {
  const r = db.prepare('SELECT * FROM routines WHERE id=?').get(c.req.param('id')) as any;
  if (!r) return c.json({ error: 'no such routine' }, 404);
  const b = await c.req.json().catch(() => ({}));
  if (b.enabled !== undefined) {
    const on = b.enabled ? 1 : 0;
    db.prepare('UPDATE routines SET enabled=?, next_run_at=? WHERE id=?').run(on, on ? nextRun(r) : null, r.id);
  }
  return c.json({ routine: db.prepare('SELECT * FROM routines WHERE id=?').get(r.id) });
});

profileApi.delete('/routines/:id', (c) => {
  const n = db.prepare('DELETE FROM routines WHERE id=?').run(c.req.param('id')).changes;
  return n ? c.json({ ok: true }) : c.json({ error: 'no such routine' }, 404);
});

profileApi.post('/routines/:id/run', (c) => {
  const r = db.prepare('SELECT * FROM routines WHERE id=?').get(c.req.param('id')) as any;
  if (!r) return c.json({ error: 'no such routine' }, 404);
  void fire({ ...r, next_run_at: r.next_run_at });
  return c.json({ ok: true }, 202);
});
