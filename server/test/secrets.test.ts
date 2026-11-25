import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The data dir is read once, when env.ts loads, so point it at a scratch folder before that.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-light-secrets-'));
process.env.BL_DATA_DIR = dir;

const mod = await import('../src/secrets.js');

test('a key saved in the browser lands in a 0600 file and on the process env', () => {
  mod.setSecret('OLLAMA_API_KEY', 'sk-test-1234');
  const out = mod.listSecrets();
  const saved = out.find((p: { name: string }) => p.name === 'OLLAMA_API_KEY');
  assert.equal(saved.set, true);
  assert.equal(saved.last4, '1234', 'the list shows a suffix, never the key');

  const file = path.join(dir, 'secrets.json');
  const mode = fs.statSync(file).mode & 0o777;
  assert.equal(mode, 0o600, 'only the owner can read the key file');
  assert.equal(JSON.parse(fsb(file)).OLLAMA_API_KEY, 'sk-test-1234');

  assert.equal(process.env.OLLAMA_API_KEY, 'sk-test-1234', 'harness processes inherit it without a restart');
  assert.ok(!JSON.stringify(out).includes('sk-test-1234'), 'the API response never carries the key');
});

test('an unknown provider name is refused, not stored', () => {
  assert.throws(() => mod.setSecret('SOME_RANDOM', 'x'), /not a provider/i);
});

test('remove deletes the key from the file and the environment', () => {
  mod.removeSecret('OLLAMA_API_KEY');
  assert.equal(mod.readSecrets().OLLAMA_API_KEY, undefined);
  assert.equal(process.env.OLLAMA_API_KEY, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

function fsb(p: string): string {
  return fs.readFileSync(p, 'utf8');
}
