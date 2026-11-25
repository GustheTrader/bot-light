import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The harness module opens the database on import, so it needs a throwaway data dir before anything
// else loads it.
const data = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'bot-light-test-'));
process.env.BL_DATA_DIR = data;
process.env.BL_SESSION_SECRET = 'test-secret';

const mod = await import('../src/harness.js');

test('the harness list is the five ACP options', () => {
  const ids = mod.HARNESSES.map((h: { id: string }) => h.id);
  assert.deepEqual(ids, ['codex', 'claude-code', 'pi', 'opencode', 'deepseek']);
  // Every option here speaks ACP; Hermes runs in-process and belongs to Bot HQ, not to lite.
  assert.ok(mod.HARNESSES.every((h: { command?: string[] }) => h.command?.length), 'every lite harness has an adapter command');
});

test('DeepSeek Harness is an ACP harness: dsh --profile acp', () => {
  const deepseek = mod.HARNESSES.find((h: { id: string }) => h.id === 'deepseek');
  assert.deepEqual(deepseek.command, ['dsh', '--profile', 'acp']);
  assert.equal(mod.isHarnessId('deepseek'), true);
  assert.equal(mod.isHarnessId('nope'), false);
});

test('each bot gets its own home and config dirs', () => {
  const a = mod.botEnvDirs('bot_a');
  const b = mod.botEnvDirs('bot_b');
  assert.match(a.HOME, /\/bot_a\//, 'the home is under a folder for this bot');
  assert.match(b.HOME, /\/bot_b\//);
  assert.notEqual(a.CLAUDE_CONFIG_DIR, b.CLAUDE_CONFIG_DIR);
  assert.notEqual(a.PI_CODING_AGENT_DIR, b.PI_CODING_AGENT_DIR);
  assert.equal(fs.existsSync(a.HOME), true, 'the home exists before the harness starts');
});
