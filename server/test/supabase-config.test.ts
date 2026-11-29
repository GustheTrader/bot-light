import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { supabaseConfig } from '../src/env.js';

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bot-light-supabase-'));
}

test('supabase.json in the data dir is read, with schema defaulting to bot_light', () => {
  const dir = scratch();
  fs.writeFileSync(
    path.join(dir, 'supabase.json'),
    JSON.stringify({ url: 'http://127.0.0.1:8000', serviceRoleKey: 'svc-key' }),
    { mode: 0o600 },
  );
  assert.deepEqual(supabaseConfig(dir, {}), {
    url: 'http://127.0.0.1:8000',
    serviceRoleKey: 'svc-key',
    schema: 'bot_light',
  });
});

test('an explicit schema in the file is kept', () => {
  const dir = scratch();
  fs.writeFileSync(
    path.join(dir, 'supabase.json'),
    JSON.stringify({ url: 'http://localhost:8000', serviceRoleKey: 'k', schema: 'bot_light_test' }),
  );
  assert.equal(supabaseConfig(dir, {})?.schema, 'bot_light_test');
});

test('BL_SUPABASE_URL and BL_SUPABASE_SERVICE_ROLE_KEY win over the file', () => {
  const dir = scratch();
  fs.writeFileSync(path.join(dir, 'supabase.json'), JSON.stringify({ url: 'http://file', serviceRoleKey: 'file-key' }));
  const got = supabaseConfig(dir, {
    BL_SUPABASE_URL: 'http://env',
    BL_SUPABASE_SERVICE_ROLE_KEY: 'env-key',
    BL_SUPABASE_SCHEMA: 'env_schema',
  });
  assert.deepEqual(got, { url: 'http://env', serviceRoleKey: 'env-key', schema: 'env_schema' });
});

test('no file and no env means null, so the SQLite store is the only one configured', () => {
  assert.equal(supabaseConfig(scratch(), {}), null);
});

test('a half-written or malformed file is ignored rather than thrown', () => {
  const dir = scratch();
  fs.writeFileSync(path.join(dir, 'supabase.json'), '{"url":"http://x"');
  assert.equal(supabaseConfig(dir, {}), null);
  fs.writeFileSync(path.join(dir, 'supabase.json'), JSON.stringify({ url: 'http://x' }));
  assert.equal(supabaseConfig(dir, {}), null, 'a key is required too');
});
