// Usage: records.mjs APP ENGINE_PROGRAM ELECTRON. The engine answers and keeps a
// made-up record over a restart, and the planner store does the same for a
// note. Everything is made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  addRecord,
  call,
  hasRecord,
} from '../../desktop-nightly/lumen-use.mjs';

const [app, program, electron] = process.argv.slice(2);
const { startEngine } = await import(
  pathToFileURL(join(app, 'src/main/lumen/engine.ts')).href
);
const folder = mkdtempSync(join(realpathSync(tmpdir()), 'records-'));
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
try {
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
  for (const mode of ['write', 'read'])
    execFileSync(
      electron,
      [join(import.meta.dirname, 'note.mjs'), mode, app, folder],
      { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
    );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
