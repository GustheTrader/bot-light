import fs from 'node:fs';
import path from 'node:path';
import { env } from './env.js';

/** The only keys the browser may write. Anything else is a typo, not a provider. */
export const PROVIDERS = [
  { name: 'OPENROUTER_API_KEY', kind: 'api', label: 'OpenRouter', hint: 'one key, every model: DeepSeek, Kimi, Claude, Qwen. Works with Pi and DeepSeek Harness' },
  { name: 'OLLAMA_API_KEY', kind: 'api', label: 'Ollama Cloud', hint: 'ollama.com key; hosts gpt-oss, deepseek, kimi, glm' },
  { name: 'DEEPSEEK_API_KEY', kind: 'api', label: 'DeepSeek direct', hint: 'platform.deepseek.com key: DeepSeek Harness and Pi' },
  { name: 'CLAUDE_CODE_OAUTH_TOKEN', kind: 'subscription', label: 'Claude plan token', hint: 'for every Claude Code bot: run `claude setup-token` and paste it (or sign in per bot from its Engine card)' },
  { name: 'ANTHROPIC_API_KEY', kind: 'api', label: 'Anthropic', hint: 'Claude Code bots set to API key; pay per token' },
  { name: 'OPENAI_API_KEY', kind: 'api', label: 'OpenAI', hint: 'Codex bots set to API key; pay per token' },
] as const;

export type ProviderName = (typeof PROVIDERS)[number]['name'];

const FILE = () => path.join(env.dataDir, 'secrets.json');

export function readSecrets(): Record<string, string> {
  try {
    const raw = fs.readFileSync(FILE(), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string' && v) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function writeSecrets(all: Record<string, string>) {
  fs.mkdirSync(env.dataDir, { recursive: true });
  const file = FILE();
  fs.writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/**
 * Keys the browser has saved. They land on `process.env` too, because that is what the harness
 * processes read: a key added in the browser works on the next turn with no restart.
 */
export function applySecrets() {
  for (const [k, v] of Object.entries(readSecrets())) if (!process.env[k]) process.env[k] = v;
}

export function setSecret(name: string, value: string) {
  if (!PROVIDERS.some((p) => p.name === name)) throw new Error(`${name} is not a provider this app knows`);
  const clean = value.trim();
  if (!clean) throw new Error('that key is empty');
  if (/\s/.test(clean)) throw new Error('a key is one word, with no spaces');
  const all = readSecrets();
  all[name] = clean;
  writeSecrets(all);
  process.env[name] = clean;
}

export function removeSecret(name: string) {
  const all = readSecrets();
  if (!all[name]) return false;
  delete all[name];
  writeSecrets(all);
  delete process.env[name];
  return true;
}

/** What the browser is allowed to see: whether it is set and its last four characters. */
export function listSecrets() {
  const all = readSecrets();
  return PROVIDERS.map((p) => {
    const v = all[p.name];
    return { name: p.name, kind: p.kind, label: p.label, hint: p.hint, set: Boolean(v), last4: v ? v.slice(-4) : '', masked: v ? `…${v.slice(-4)}` : '' };
  });
}
