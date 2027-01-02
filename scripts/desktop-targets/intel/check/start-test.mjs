// Usage: start-test.mjs APP ELECTRON OUT. The packed app opens, its engine
// answers and keeps a made-up record over a restart, and the planner store does
// the same for a note. Everything is made up.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  addRecord,
  call,
  hasRecord,
} from '../../../desktop-nightly/lumen-use.mjs';

const [app, electron, out] = process.argv.slice(2);
const bundle = join(app, 'release/mac/Tuturuuu.app');
const program = join(bundle, 'Contents/Resources/lumen/lumen');
const binary = join(bundle, 'Contents/MacOS/Tuturuuu');
const running = () =>
  spawnSync('pgrep', ['-f', 'Tuturuuu.app/Contents/'], { encoding: 'utf8' })
    .status === 0;

for (const file of [binary, program])
  assert.equal(
    execFileSync('lipo', ['-archs', file], { encoding: 'utf8' }).trim(),
    'x86_64',
    file
  );

execFileSync('open', ['-n', bundle]);
await sleep(30_000);
assert(running(), 'The app is not running');
execFileSync('screencapture', ['-x', join(out, 'first-start.png')]);
console.log('The app opened and stayed open');
spawnSync('pkill', ['-f', 'Tuturuuu.app/Contents/']);
for (let tries = 0; running() && tries < 60; tries += 1) await sleep(500);
assert(!running(), 'The app did not end');

const { startEngine } = await import(
  pathToFileURL(join(app, 'src/main/lumen/engine.ts')).href
);
const folder = mkdtempSync(join(realpathSync(tmpdir()), 'intel-check-'));
const start = () =>
  startEngine({
    folder,
    program,
    offline: false,
    keychain: false,
    contract: { version: null, format: 23 },
  });
async function withEngine(use) {
  const engine = await start();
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
