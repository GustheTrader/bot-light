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
  /** Unset keeps the app loopback-only. Set it before the app is reachable from anywhere else. */
  accessToken: process.env.BL_ACCESS_TOKEN ?? '',
};
