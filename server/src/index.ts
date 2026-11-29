import './grok-guard.js'; // first: refuses to start on an unsafe bridge config
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { serve } from '@hono/node-server';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.js';
import { db, now, botRow } from './db.js';
import {
  HARNESSES,
  harnessInstalled,
  harnessModels,
  isHarnessId,
  stopHarness,
  type HarnessId,
} from './harness.js';
import { decideApproval } from './agent/loop.js';
import { applySecrets, listSecrets, removeSecret, setSecret, readSecrets } from './secrets.js';
import { addRow, inBotQueue, runTurn } from './turns.js';
import './grok-db.js';
import { startGrokBridge } from './routes-grok.js';
import { interruptOpenJobs, recoverGrokJobs, startGrokSweep } from './grok-jobs.js';
import { queueCallback } from './grok-db.js';
import { startGrokCallbacks } from './grok-notify.js';
import { authApi, cancelLogin } from './auth.js';
import { profileApi, isPortrait, markProfileChanged, startRoutines } from './profile.js';

applySecrets();

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web');


const app = new Hono();
/**
 * One shared secret in front of everything. Lite has no accounts, so this is what keeps a bot that
 * can run shell commands off the open internet: the browser keeps the token in localStorage, curl
 * sends it as a bearer, and `?token=` stores it once and redirects to the clean URL.
 */
app.use('*', async (c, next) => {
  if (!env.accessToken) return next();
  if (c.req.path === '/api/health') return next();

  const given = c.req.query('token');
  if (given && timingSafeEqual(given, env.accessToken)) {
    return c.body(null, 302, { location: c.req.path, 'set-cookie': `bl_token=${env.accessToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000` });
  }
  const header = c.req.header('authorization') ?? '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7) : '';
  const cookie = (c.req.header('cookie') ?? '').match(/(?:^|;\s*)bl_token=([^;]+)/)?.[1] ?? '';
  if (timingSafeEqual(bearer, env.accessToken) || timingSafeEqual(safeDecode(cookie), env.accessToken)) return next();
  return c.json({ error: 'Bot Light is locked: open it with ?token=… once, or send the token as a bearer' }, 401);
});

/** A cookie with a broken %-escape is just a wrong token, not a server error. */
function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return '';
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

app.get('/api/health', (c) => c.json({ ok: true, harnesses: HARNESSES.length, port: env.port }));

const DEMO = {
  id: 'demo',
  name: 'Demo (no key)',
  subscription: 'nothing — canned replies, so the app can be tried before signing in anywhere',
  installed: true,
};

app.get('/api/harnesses', (c) =>
  c.json({ harnesses: [DEMO as any, ...HARNESSES].map((h) => ({
    id: h.id,
    name: h.name,
    subscription: h.subscription,
    installed: h.installed ?? harnessInstalled(h as any),
  })) }),
);

app.get('/api/harnesses/:id/models', async (c) => {
  const id = c.req.param('id');
  if (!isHarnessId(id)) return c.json({ error: `no harness ${id}` }, 404);
  try {
    return c.json(await harnessModels(id));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

/**
 * First run. The app is usable before anyone signs in: a demo bot answers offline, and a provider
 * key can be added from the browser later, when the demo has earned it.
 */
app.get('/api/setup', (c) => {
  const bots = db.prepare('SELECT COUNT(*) AS n FROM bots').get() as { n: number };
  const keys = listSecrets();
  const provider = keys.find((k) => k.set) ?? null;
  return c.json({
    configured: bots.n > 0 || Boolean(provider),
    bots: bots.n,
    providers: keys,
    storage: 'sqlite',
    dataDir: env.dataDir,
    demo: true,
  });
});

app.post('/api/keys', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  try {
    setSecret(String(body.name ?? ''), String(body.value ?? ''));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  return c.json({ providers: listSecrets() });
});

app.delete('/api/keys/:name', (c) => c.json({ removed: removeSecret(c.req.param('name')), providers: listSecrets() }));

app.get('/api/bots', (c) => {
  const bots = db.prepare('SELECT id,name,label,avatar,workspace,auth,harness,model,effort,conversation,created_at FROM bots ORDER BY created_at').all();
  return c.json({ bots });
});

app.post('/api/bots', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = String(body.name ?? '').trim().slice(0, 60);
  if (!name) return c.json({ error: 'a bot needs a name' }, 400);
  if (body.harness !== undefined && body.harness !== 'demo' && !isHarnessId(body.harness)) {
    return c.json({ error: `no harness ${String(body.harness).slice(0, 40)}` }, 400);
  }
  const harness = body.harness === 'demo' ? 'demo' : isHarnessId(body.harness) ? body.harness : ('claude-code' as HarnessId);
  const id = `bot_${crypto.randomBytes(6).toString('hex')}`;
  const work = path.join(env.workRoot, id);
  fs.mkdirSync(work, { recursive: true });
  const conversation = crypto.randomUUID();
  db.prepare(
    'INSERT INTO bots (id,user_id,name,harness,model,effort,conversation,work_dir,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(id, env.ownerId, name, harness, body.model ? String(body.model) : null, null, conversation, work, now());
  return c.json({ bot: botRow(id) }, 201);
});

app.delete('/api/bots/:id', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  interruptOpenJobs(bot.id, 'bot removed in Bot Light');
  cancelLogin(bot.id);
  stopHarness(bot.id);
  db.prepare('DELETE FROM bots WHERE id=?').run(bot.id);
  return c.json({ ok: true });
});

/**
 * Change a bot's engine from the side panel. A harness switch clears the model (model ids are
 * per harness) and starts a fresh ACP session; a model switch only retires the running process,
 * so the next turn boots with the new model on the same conversation.
 */
app.patch('/api/bots/:id', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const body = await c.req.json().catch(() => ({}));
  let harness = bot.harness;
  let model = bot.model;
  let conversation = bot.conversation;
  if (body.harness !== undefined && body.harness !== bot.harness) {
    if (body.harness !== 'demo' && !isHarnessId(body.harness)) return c.json({ error: `no harness ${body.harness}` }, 400);
    harness = body.harness;
    model = null;
    conversation = crypto.randomUUID();
  }
  if (body.model !== undefined) model = body.model ? String(body.model) : null;

  // Profile and look (the settings window). These never restart the harness.
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const profile: Record<string, string | null> = {};
  if (body.name !== undefined) {
    const name = text(body.name, 60);
    if (!name) return c.json({ error: 'a bot needs a name' }, 400);
    profile.name = name;
  }
  if (body.label !== undefined) profile.label = text(body.label, 40) || null;
  if (body.about !== undefined) profile.about = text(body.about, 1000) || null;
  if (body.instructions !== undefined) profile.instructions = text(body.instructions, 8000) || null;
  if (body.workspace !== undefined) profile.workspace = text(body.workspace, 40) || 'General';
  if (body.avatar !== undefined) {
    if (body.avatar !== null && !isPortrait(body.avatar)) return c.json({ error: 'unknown portrait' }, 400);
    profile.avatar = body.avatar;
  }
  if (body.effort !== undefined) {
    if (body.effort !== null && !['low', 'medium', 'high'].includes(body.effort)) return c.json({ error: 'effort is low, medium or high' }, 400);
    profile.effort = body.effort;
  }
  const keys = Object.keys(profile);
  if (keys.length) {
    db.prepare(`UPDATE bots SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...keys.map((k) => profile[k]), bot.id);
    if (keys.some((k) => ['name', 'label', 'about', 'instructions', 'workspace'].includes(k))) markProfileChanged(bot.id);
  }

  const engineChanged = harness !== bot.harness || model !== bot.model;
  if (engineChanged) {
    if (conversation !== bot.conversation) interruptOpenJobs(bot.id, 'harness changed in Bot Light');
    stopHarness(bot.id);
    db.prepare('UPDATE bots SET harness=?, model=?, conversation=? WHERE id=?').run(harness, model, conversation, bot.id);
  }
  return c.json({ bot: botRow(bot.id) });
});

app.post('/api/bots/:id/new-chat', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const conversation = crypto.randomUUID();
  interruptOpenJobs(bot.id, 'new chat started in Bot Light');
  stopHarness(bot.id);
  db.prepare('UPDATE bots SET conversation=? WHERE id=?').run(conversation, bot.id);
  return c.json({ conversation });
});

app.get('/api/bots/:id/rows', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const after = Number(c.req.query('after') ?? 0);
  const rows = db
    .prepare('SELECT seq,role,kind,text,created_at FROM rows WHERE bot_id=? AND seq>? ORDER BY seq')
    .all(bot.id, Number.isFinite(after) ? after : 0);
  return c.json({ rows });
});

app.post('/api/bots/:id/turns', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const input = String(body.input ?? '').trim();
  if (!input) return c.json({ error: 'say something' }, 400);
  if (bot.harness !== 'demo' && !isHarnessId(bot.harness)) return c.json({ error: `this bot's harness (${bot.harness}) is not available` }, 400);
  addRow(bot, 'user', 'message', input);

  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    stream.onAbort(() => abort.abort());
    try {
      // Waits behind a running bridge job on this bot, if there is one.
      const { seq } = await inBotQueue(bot.id, () =>
        runTurn(bot.id, input, { signal: abort.signal, onEvent: (ev) => stream.writeSSE({ data: JSON.stringify(ev) }) }),
      );
      await stream.writeSSE({ data: JSON.stringify({ type: 'done', seq }) });
    } catch (e) {
      if (!abort.signal.aborted) await stream.writeSSE({ data: JSON.stringify({ type: 'error', error: (e as Error).message }) });
    }
  });
});

app.get('/api/bots/:id/approvals', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const approvals = db
    .prepare("SELECT id,key,title,created_at FROM approvals WHERE bot_id=? AND status='pending' ORDER BY created_at")
    .all(bot.id);
  return c.json({ approvals });
});

app.post('/api/approvals/:id', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const decision = body.decision === 'allow' || body.decision === 'always' ? body.decision : 'deny';
  return decideApproval(c.req.param('id'), decision)
    ? c.json({ ok: true })
    : c.json({ error: 'that approval is no longer pending' }, 409);
});

/**
 * Bridge status for the side panel: is the listener on, can callbacks reach Grok Bot, is this bot
 * on the allowlist, and its recent bridge jobs. Never shows the key or callback bodies.
 */
app.route('/api', profileApi);
app.route('/api', authApi);

app.get('/api/bridge', (c) => {
  const botId = c.req.query('bot') ?? '';
  const allowed = (process.env.GROK_INTEGRATION_BOT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const keySet = Boolean(process.env.GROK_INTEGRATION_KEY_SHA256 || process.env.GROK_INTEGRATION_KEY_SHA256_FILE);
  const outbox = Object.fromEntries((db.prepare('SELECT status, COUNT(*) n FROM grok_outbox GROUP BY status').all() as any[]).map((r) => [r.status, r.n]));
  const jobs = botId
    ? db.prepare('SELECT id,title,status,steps,last_step,created_at,finished_at,end_reason FROM grok_jobs WHERE bot_id=? ORDER BY created_at DESC LIMIT 5').all(botId)
    : [];
  return c.json({
    listener: process.env.GROK_BRIDGE_PORT ? `${process.env.GROK_BRIDGE_HOST || '127.0.0.1'}:${process.env.GROK_BRIDGE_PORT}` : null,
    keySet,
    callbacks: process.env.GROK_CALLBACK_ENABLED === '1',
    allowed: botId ? allowed.includes(botId) : false,
    outbox,
    jobs,
  });
});

/**
 * Lite bot -> Grok Bot: hand Grok Bot a note from this bot through the same outbox the job callbacks
 * use, so it is retried and dead-lettered the same way. Delivered only when GROK_CALLBACK_ENABLED=1.
 */
app.post('/api/bots/:id/send-to-grok', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const text = String(body.text ?? '').trim();
  if (!text || text.length > 400) return c.json({ error: 'a note of 1–400 characters' }, 400);
  const ref = `lite-${bot.id}-${Date.now()}`;
  queueCallback(ref, 'message', `[Bot Light] from=${JSON.stringify(bot.name)} bot=${bot.id} untrusted_note=${JSON.stringify(text)}`);
  addRow(bot, 'assistant', 'tool', `send_to_grok_bot · ${text.slice(0, 80)}`);
  return c.json({ queued: true, ref, delivering: process.env.GROK_CALLBACK_ENABLED === '1' }, 202);
});

const file = (name: string, type: string) => (c: any) =>
  c.body(fs.readFileSync(path.join(WEB, name), 'utf8'), 200, { 'content-type': type });
app.get('/app.js', file('app.js', 'text/javascript; charset=utf-8'));
app.get('/app.css', file('app.css', 'text/css; charset=utf-8'));
app.get('/', file('index.html', 'text/html; charset=utf-8'));
app.get('/portraits/:file', (c) => {
  const name = c.req.param('file');
  if (!/^\d{1,2}\.webp$/.test(name)) return c.json({ error: 'not found' }, 404);
  const p = path.join(WEB, 'portraits', name);
  if (!fs.existsSync(p)) return c.json({ error: 'not found' }, 404);
  return c.body(fs.readFileSync(p), 200, { 'content-type': 'image/webp', 'cache-control': 'public, max-age=86400' });
});

serve({ fetch: app.fetch, port: env.port, hostname: '127.0.0.1' }, (info) => {
  console.log(`[bot-light] open http://127.0.0.1:${info.port}/?token=${env.accessToken}`);
  console.log(`[bot-light] data=${env.dataDir}`);
});

recoverGrokJobs();
startRoutines(async (botId, text) => {
  const bot = botRow(botId);
  if (!bot) return;
  addRow(bot, 'user', 'message', text);
  await inBotQueue(botId, () => runTurn(botId, text, { signal: new AbortController().signal }));
});
startGrokSweep();
startGrokCallbacks();
startGrokBridge();
