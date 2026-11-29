import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = process.env.BL_DATA_DIR ?? '/root/grokbot-lite';

fs.mkdirSync(dataDir, { recursive: true });

const secretFile = path.join(dataDir, 'session-secret');
function sessionSecret(): string {
  if (process.env.BL_SESSION_SECRET) return process.env.BL_SESSION_SECRET;
  try {
    return fs.readFileSync(secretFile, 'utf8').trim();
  } catch {
    const made = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, made, { mode: 0o600 });
    return made;
  }
}

/** The browser needs a token to get in; a fresh install has none, so make one rather than expose itself. */
function accessToken(): string {
  if (process.env.BL_ACCESS_TOKEN) return process.env.BL_ACCESS_TOKEN;
  const file = path.join(dataDir, 'token');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const made = crypto.randomBytes(18).toString('hex');
    fs.writeFileSync(file, `${made}\n`, { mode: 0o600 });
    return made;
  }
}

/**
 * Supabase is optional and off by default: SQLite at <dataDir>/lite.db is the shipped store.
 * When <dataDir>/supabase.json exists (or BL_SUPABASE_URL + BL_SUPABASE_SERVICE_ROLE_KEY are set),
 * a Supabase-backed store has somewhere to point. The file is 0600 and holds the admin key.
 */
export function supabaseConfig(dir: string, proc: NodeJS.ProcessEnv = process.env): { url: string; serviceRoleKey: string; schema: string } | null {
  const url = proc.BL_SUPABASE_URL;
  const key = proc.BL_SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) return { url, serviceRoleKey: key, schema: proc.BL_SUPABASE_SCHEMA ?? 'bot_light' };
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'supabase.json'), 'utf8')) as Record<string, unknown>;
    const { url: u, serviceRoleKey: k, schema } = raw;
    if (typeof u === 'string' && u && typeof k === 'string' && k) {
      return { url: u, serviceRoleKey: k, schema: typeof schema === 'string' && schema ? schema : 'bot_light' };
    }
  } catch {}
  return null;
}

export const env = {
  dataDir,
  dbPath: path.join(dataDir, 'lite.db'),
  sessionSecret: sessionSecret(),
  port: Number(process.env.PORT ?? 8811),
  /** Bots run here, one folder each. */
  workRoot: process.env.BL_WORK_ROOT ?? path.join(dataDir, 'work'),
  /** The single owner. Lite has no accounts, so every bot belongs to this id. */
  ownerId: process.env.BL_OWNER_ID ?? 'owner',
  /** Empty means no MCP server of our own; bots get the harness's own tools only. */
  mcpBaseUrl: process.env.BL_MCP_BASE_URL ?? '',
  /** Set BL_ACCESS_TOKEN to fix it yourself; otherwise one is generated into <dataDir>/token on first boot. */
  accessToken: accessToken(),
  /** null means the SQLite store is the only one configured. */
  supabase: supabaseConfig(dataDir),
};
