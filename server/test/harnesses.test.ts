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

test('the harness list is the six options, Hermes first', () => {
  const ids = mod.HARNESSES.map((h: { id: string }) => h.id);
  assert.deepEqual(ids, ['hermes', 'codex', 'claude-code', 'pi', 'opencode', 'deepseek']);
  assert.equal(mod.HARNESSES[0].command, undefined, 'Hermes runs in-process, it has no adapter');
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
