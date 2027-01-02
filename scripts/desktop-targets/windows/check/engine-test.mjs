// Usage: engine-test.mjs APP_SOURCE ENGINE_PROGRAM. The engine program starts on
// Windows, answers, and keeps a made-up record over a restart.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  addRecord,
  call,
  hasRecord,
} from '../../../desktop-nightly/lumen-use.mjs';

const [source, program] = process.argv.slice(2).map((path) => resolve(path));
const { startEngine } = await import(
  pathToFileURL(join(source, 'apps/desktop/app/src/main/lumen/engine.ts')).href
);
const folder = mkdtempSync(join(realpathSync(tmpdir()), 'engine-check-'));
async function withEngine(use) {
  const engine = await startEngine({
    folder,
    program,
    offline: false,
    keychain: false,
    contract: { version: null, format: 23 },
  });
  try {
    return await use(await engine.ready);
  } finally {
    await engine.stop();
    await engine.gone;
  }
}
const list = await withEngine(async (session) => {
  assert.equal((await call(session, 'GET', 'meta')).status, 200);
  console.log('The engine answered');
  const made = await addRecord(session);
  assert(made.list, made.code);
  return made.list;
});
await withEngine(async (session) => {
  assert(await hasRecord(session, list), 'The record is gone');
  console.log('The engine kept the made-up record over a restart');
});
rmSync(folder, { recursive: true, force: true });
