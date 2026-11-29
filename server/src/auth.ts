import { Hono } from 'hono';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { db, botRow } from './db.js';
import { botEnvDirs, claimOwnAuth, releaseOwnAuth, stopHarness, SHARED_AUTH, type AuthMode, type AuthFile } from './harness.js';

/**
 * Both ways in, per bot, for the two harnesses that offer them:
 *
 *   Codex        subscription = ChatGPT sign-in (OAuth)      api = OPENAI_API_KEY
 *   Claude Code  subscription = Claude sign-in (OAuth)       api = ANTHROPIC_API_KEY
 *
 * A subscription sign-in can be done from the browser: Claude's is Bot HQ's flow (open the link,
 * approve, paste the code back), Codex's is ChatGPT's device code. Either one signs in the bot's own
 * config folder, never your home folder, and nothing here ever sees a token: the CLI exchanges the
 * code and stores the credential where the bot's harness reads it.
 */

const AUTH_HARNESSES = new Set(['codex', 'claude-code']);
const masked = (v?: string) => (v ? `…${v.slice(-4)}` : '');
const readJson = (p: string): any => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

function claudeSignedIn(botId: string): { ok: boolean; how: string } {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return { ok: true, how: `Claude plan token from Setup ${masked(process.env.CLAUDE_CODE_OAUTH_TOKEN)}` };
  const dirs = botEnvDirs(botId);
  const own = readJson(path.join(dirs.CLAUDE_CONFIG_DIR ?? '', '.credentials.json'))?.claudeAiOauth;
  if (own?.accessToken || own?.refreshToken) return { ok: true, how: 'Signed in with Claude (this bot)' };
  return { ok: false, how: 'Not signed in' };
}

function codexSignedIn(botId: string): { ok: boolean; how: string } {
  const dirs = botEnvDirs(botId);
  const own = readJson(path.join(dirs.CODEX_HOME ?? '', 'auth.json'));
  if (own?.tokens) return { ok: true, how: 'Signed in with ChatGPT' };
  const shared = readJson(SHARED_AUTH.codex());
  if (shared?.tokens) return { ok: true, how: 'Signed in with ChatGPT (this computer)' };
  return { ok: false, how: 'Not signed in' };
}

export function authStatus(botId: string, harness: string, mode: AuthMode) {
  if (!AUTH_HARNESSES.has(harness)) return { supported: false as const };
  const key = harness === 'codex' ? process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
  return {
    supported: true as const,
    mode,
    subscription: harness === 'codex' ? codexSignedIn(botId) : claudeSignedIn(botId),
    api: { ok: Boolean(key), how: key ? `${harness === 'codex' ? 'OpenAI' : 'Anthropic'} key ${masked(key)}` : `No ${harness === 'codex' ? 'OpenAI' : 'Anthropic'} key saved`, keyName: harness === 'codex' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY' },
    login: loginState(botId),
  };
}

// ---- browser sign-in ----

type Pending =
  | { kind: 'claude'; child: ChildProcess; out: () => string; done: Promise<number | null>; timer: NodeJS.Timeout }
  | { kind: 'codex'; child: ChildProcess; out: () => string; done: Promise<number | null>; timer: NodeJS.Timeout; url: string; code: string; result?: 'done' | string };

const pending = new Map<string, Pending>();
const CLAUDE_LINK = /https:\/\/claude\.(?:ai|com)\/(?:oauth|cai\/oauth)\/authorize\?[^\s]+/;
const CODEX_LINK = /https:\/\/auth\.openai\.com\/\S+/;
const CODEX_CODE = /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/;
const WAIT_MS = 10 * 60_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const clean = (t: string) => t.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
const tail = (t: string) => clean(t).replace(CLAUDE_LINK, '').replace(CODEX_LINK, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()?.slice(-300) ?? '';

function kill(child: ChildProcess) {
  try {
    if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else child.kill('SIGTERM');
  } catch { /* already gone */ }
}

export function cancelLogin(botId: string) {
  const p = pending.get(botId);
  if (!p) return;
  pending.delete(botId);
  clearTimeout(p.timer);
  kill(p.child);
  giveBackIfEmpty(botId, p.kind);
}

/** A sign-in that ended without writing a login gives the bot your shared sign-in back. */
function giveBackIfEmpty(botId: string, which: AuthFile) {
  const dirs = botEnvDirs(botId);
  const file = which === 'codex' ? path.join(dirs.CODEX_HOME ?? '', 'auth.json') : path.join(dirs.CLAUDE_CONFIG_DIR ?? '', '.credentials.json');
  const j = readJson(file);
  const signedIn = which === 'codex'
    ? Boolean(j?.tokens || j?.OPENAI_API_KEY)
    : Boolean(j?.claudeAiOauth?.accessToken || j?.claudeAiOauth?.refreshToken);
  if (!signedIn) releaseOwnAuth(botId, which);
}

function loginState(botId: string) {
  const p = pending.get(botId);
  if (!p) return null;
  if (p.kind === 'claude') return { kind: 'claude' as const, state: 'waiting-for-code' };
  return { kind: 'codex' as const, state: p.result === 'done' ? 'done' : p.result ? 'error' : 'waiting', url: p.url, code: p.code, error: p.result && p.result !== 'done' ? p.result : null };
}

/** Find a CLI on PATH (Windows: the .exe). */
function which(bin: string): string | null {
  const r = process.platform === 'win32'
    ? spawnSync('where', [`${bin}.exe`], { encoding: 'utf8', windowsHide: true })
    : spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split(/\r?\n/).find((l) => l.trim())?.trim() ?? null : null;
}

/** A clean environment for a sign-in CLI: no keys, and a BROWSER that does nothing (the person opens the link). */
function loginEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USER', 'USERNAME', 'LANG', 'PROGRAMDATA', 'ProgramFiles'];
  const out: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k] !== undefined) out[k] = process.env[k];
  return { ...out, BROWSER: process.platform === 'win32' ? 'none' : '/bin/true', NO_COLOR: '1', ...extra };
}

function run(bin: string, args: string[], env: NodeJS.ProcessEnv) {
  let text = '';
  const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
  child.stdout?.on('data', (d: Buffer) => { text = (text + d.toString('utf8')).slice(-8000); });
  child.stderr?.on('data', (d: Buffer) => { text = (text + d.toString('utf8')).slice(-8000); });
  const done = new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
    child.on('error', () => resolve(-1));
  });
  return { child, out: () => text, done };
}

/** Claude: start `claude auth login` in the bot's own config folder; returns the link to open. */
async function startClaude(botId: string): Promise<string> {
  const bin = which('claude');
  if (!bin) throw new Error('Claude Code is not installed on this computer, so it cannot sign in. Install it, or use an API key.');
  const dir = botEnvDirs(botId).CLAUDE_CONFIG_DIR;
  if (!dir) throw new Error('This bot has no config folder of its own (BL_BOT_HOME=shared).');
  claimOwnAuth(botId, 'claude');
  const r = run(bin, ['auth', 'login', '--claudeai'], loginEnv({ CLAUDE_CONFIG_DIR: dir }));
  const mine: Pending = { kind: 'claude', ...r, timer: setTimeout(() => cancelLogin(botId), WAIT_MS) };
  pending.set(botId, mine);
  let exited = false;
  void r.done.then(() => { exited = true; });
  for (let i = 0; i < 100 && !exited && pending.get(botId) === mine && !CLAUDE_LINK.test(r.out()); i++) await sleep(200);
  const link = r.out().match(CLAUDE_LINK)?.[0];
  if (!link || exited) {
    cancelLogin(botId);
    throw new Error(tail(r.out()) || 'Claude Code did not offer a sign-in link.');
  }
  return link;
}

async function finishClaude(botId: string, code: string) {
  const p = pending.get(botId);
  if (!p || p.kind !== 'claude') throw new Error('That sign-in has expired. Start it again.');
  const c = code.trim();
  if (!c || c.length > 2000 || /\s/.test(c)) throw new Error('That does not look like the code from Claude.');
  pending.delete(botId);
  clearTimeout(p.timer);
  p.child.stdin?.end(`${c}\n`);
  let t: NodeJS.Timeout | undefined;
  const exit = await Promise.race([p.done, new Promise<'timeout'>((r) => { t = setTimeout(() => r('timeout'), 45_000); })]);
  clearTimeout(t);
  if (exit === 'timeout') {
    kill(p.child);
    giveBackIfEmpty(botId, 'claude');
    throw new Error('Claude Code did not finish the sign-in in time.');
  }
  if (exit !== 0) {
    giveBackIfEmpty(botId, 'claude');
    throw new Error(tail(p.out()) || 'Claude did not accept the code.');
  }
}

/** Codex: start `codex login --device-auth` in the bot's own CODEX_HOME; returns the page and code to enter. */
async function startCodex(botId: string): Promise<{ url: string; code: string }> {
  const bin = process.env.CODEX_PATH || which('codex');
  if (!bin) throw new Error('The Codex CLI is not installed on this computer, so it cannot sign in. Install it, or use an API key.');
  const dir = botEnvDirs(botId).CODEX_HOME;
  if (!dir) throw new Error('This bot has no config folder of its own (BL_BOT_HOME=shared).');
  claimOwnAuth(botId, 'codex');
  const r = run(bin, ['login', '--device-auth'], loginEnv({ CODEX_HOME: dir }));
  const mine: Extract<Pending, { kind: 'codex' }> = { kind: 'codex', ...r, timer: setTimeout(() => cancelLogin(botId), WAIT_MS), url: '', code: '' };
  pending.set(botId, mine);
  let exited = false;
  void r.done.then((code) => {
    exited = true;
    if (pending.get(botId) !== mine) return;
    clearTimeout(mine.timer);
    mine.result = code === 0 ? 'done' : tail(r.out()) || 'Codex did not finish the sign-in.';
    if (code === 0) stopHarness(botId); // the next turn starts with the new login
    else giveBackIfEmpty(botId, 'codex');
  });
  for (let i = 0; i < 75 && !exited; i++) {
    const t = clean(r.out());
    if (CODEX_LINK.test(t) && CODEX_CODE.test(t)) break;
    await sleep(200);
  }
  const t = clean(r.out());
  const url = t.match(CODEX_LINK)?.[0];
  const code = t.match(CODEX_CODE)?.[0];
  if (!url || !code) {
    cancelLogin(botId);
    throw new Error(tail(t) || 'Codex did not offer a sign-in code.');
  }
  mine.url = url;
  mine.code = code;
  return { url, code };
}

// ---- routes ----

export const authApi = new Hono();

authApi.get('/bots/:id/auth', (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  return c.json(authStatus(bot.id, bot.harness, bot.auth));
});

authApi.post('/bots/:id/auth', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const b = await c.req.json().catch(() => ({}));
  if (b.mode !== 'subscription' && b.mode !== 'api') return c.json({ error: 'mode is subscription or api' }, 400);
  db.prepare('UPDATE bots SET auth=? WHERE id=?').run(b.mode, bot.id);
  stopHarness(bot.id); // the harness process holds its credentials; the next turn starts with the new ones
  return c.json(authStatus(bot.id, bot.harness, b.mode));
});

authApi.post('/bots/:id/login', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  cancelLogin(bot.id);
  try {
    if (bot.harness === 'claude-code') return c.json({ kind: 'claude', url: await startClaude(bot.id) });
    if (bot.harness === 'codex') return c.json({ kind: 'codex', ...(await startCodex(bot.id)) });
    if (bot.harness === 'demo') return c.json({ error: 'The demo bot needs no sign-in.' }, 400);
    return c.json({ error: `${bot.harness} has no browser sign-in here: give it a key in Setup, or sign in with its own CLI.` }, 400);
  } catch (e) {
    return c.json({ error: (e as Error).message.slice(0, 300) }, 502);
  }
});

authApi.post('/bots/:id/login/finish', async (c) => {
  const bot = botRow(c.req.param('id'));
  if (!bot) return c.json({ error: 'no such bot' }, 404);
  const b = await c.req.json().catch(() => ({}));
  try {
    await finishClaude(bot.id, String(b.code ?? ''));
    stopHarness(bot.id);
    return c.json(authStatus(bot.id, bot.harness, bot.auth));
  } catch (e) {
    return c.json({ error: (e as Error).message.slice(0, 300) }, 400);
  }
});

authApi.delete('/bots/:id/login', (c) => {
  cancelLogin(c.req.param('id'));
  return c.json({ ok: true });
});
