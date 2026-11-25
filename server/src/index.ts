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
  harnessTurn,
  isHarnessId,
  stopHarness,
  type HarnessId,
} from './harness.js';
import { decideApproval } from './agent/loop.js';
import { applySecrets, listSecrets, removeSecret, setSecret, readSecrets } from './secrets.js';
import { demoTurn } from './demo.js';

applySecrets();

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web');

const STANDING =
  'You are a bot in Bot Light: a small, local chat app for one person, run by an agent harness. ' +
  'Answer in the conversation. When you run commands or edit files, say what you did in one line.';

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
  if (timingSafeEqual(bearer, env.accessToken) || timingSafeEqual(decodeURIComponent(cookie), env.accessToken)) return next();
  return c.json({ error: 'Bot Light is locked: open it with ?token=… once, or send the token as a bearer' }, 401);
});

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
  const bots = db.prepare('SELECT id,name,harness,model,effort,conversation,created_at FROM bots ORDER BY created_at').all();
  return c.json({ bots });
});

app.post('/api/bots', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = String(body.name ?? '').trim();
  if (!name) return c.json({ error: 'a bot needs a name' }, 400);
  const harness =
    body.harness === 'demo' ? 'demo' : isHarnessId(body.harness) ? body.harness : ('claude-code' as HarnessId);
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
  stopHarness(bot.id);
  db.prepare('DELETE FROM bots WHERE id=?').run(bot.id);
  return c.json({ ok: true });
});

app.post('/api/bots/:id/new-chat', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const conversation = crypto.randomUUID();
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
  const isDemo = bot.harness === 'demo';
  if (!isDemo && !isHarnessId(bot.harness)) return c.json({ error: `this bot's harness (${bot.harness}) is not available` }, 400);

  const add = (role: string, kind: string, text: string) =>
    Number(
      db
        .prepare('INSERT INTO rows (bot_id,conversation,role,kind,text,created_at) VALUES (?,?,?,?,?,?)')
        .run(bot.id, bot.conversation, role, kind, text, now()).lastInsertRowid,
    );
  add('user', 'message', input);

  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    stream.onAbort(() => abort.abort());
    let said = '';
    try {
      const turn = isDemo
        ? demoTurn({ input, signal: abort.signal })
        : harnessTurn({
            botId: bot.id,
            harness: bot.harness as HarnessId,
            screenId: null,
            conversation: bot.conversation,
            input,
            instructions: STANDING,
            effort: bot.effort ?? undefined,
            model: bot.model,
            signal: abort.signal,
          });
      for await (const ev of turn) {
        if (abort.signal.aborted) break;
        const d: any = ev.data;
        if (ev.type === 'response.output_text.delta' && typeof d?.delta === 'string') {
          said += d.delta;
          await stream.writeSSE({ data: JSON.stringify({ type: 'delta', text: d.delta }) });
        } else if (ev.type === 'response.output_item.added' && d?.item?.type === 'function_call') {
          let title = '';
          try {
            title = JSON.parse(d.item.arguments ?? '{}').title ?? '';
          } catch {
            /* the call has no readable arguments */
          }
          const line = `${d.item.name}${title ? ` · ${title}` : ''}`;
          add('assistant', 'tool', line);
          await stream.writeSSE({ data: JSON.stringify({ type: 'tool', text: line }) });
        }
      }
    } catch (e) {
      const error = (e as Error).message;
      if (!abort.signal.aborted) await stream.writeSSE({ data: JSON.stringify({ type: 'error', error }) });
      if (said) add('assistant', 'message', said);
      return;
    }
    const seq = said ? add('assistant', 'message', said) : null;
    await stream.writeSSE({ data: JSON.stringify({ type: 'done', seq }) });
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

const file = (name: string, type: string) => (c: any) =>
  c.body(fs.readFileSync(path.join(WEB, name), 'utf8'), 200, { 'content-type': type });
app.get('/app.js', file('app.js', 'text/javascript; charset=utf-8'));
app.get('/app.css', file('app.css', 'text/css; charset=utf-8'));
app.get('/', file('index.html', 'text/html; charset=utf-8'));

serve({ fetch: app.fetch, port: env.port, hostname: '127.0.0.1' }, (info) => {
  console.log(`[bot-light] open http://127.0.0.1:${info.port}/?token=${env.accessToken}`);
  console.log(`[bot-light] data=${env.dataDir}`);
});
