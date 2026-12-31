import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { isLeftOut, ownPort, surroundings } from '../src/main/lumen/engine.ts';
import { anEngine, ask } from './engine-session.ts';
import { aFolder, aProgram } from './lumen-help.ts';

const noWindows = { skip: process.platform === 'win32' };

test('the engine gets our folder and nothing it need not know', () => {
  const given = {
    HOME: '/Users/anna',
    LUMEN_HOME: '/Users/anna/.lumen',
    LUMEN_KEYCHAIN: 'on',
    NODE_OPTIONS: '--inspect',
    ELECTRON_RUN_AS_NODE: '1',
    DYLD_INSERT_LIBRARIES: '/tmp/x',
    LD_PRELOAD: '/tmp/x',
    OPENAI_API_KEY: 'x',
    PATH: '/tmp/evil',
  };
  const folder = '/data/Lumen';
  for (const keychain of [true, false]) {
    // Said either way, before the first line of the engine runs.
    for (const offline of [true, false]) {
      const { LUMEN_OFFLINE } = surroundings(
        { folder, keychain, offline },
        { ...given, LUMEN_OFFLINE: offline ? '0' : '1' }
      );
      assert.equal(LUMEN_OFFLINE, offline ? '1' : '0');
    }
    const env = surroundings({ folder, keychain, offline: true }, given);
    assert.equal(env.LUMEN_HOME, join(folder, 'data'));
    // On a Mac the engine's guardian is told in another way, and says it.
    if (process.platform === 'darwin')
      assert.deepEqual(Object.keys(env).sort(), [
        'HOME',
        'LUMEN_HOME',
        'LUMEN_OFFLINE',
        'TMPDIR',
      ]);
    else assert.equal(env.LUMEN_KEYCHAIN, keychain ? undefined : 'off');
    // Only the app's own word lets the engine work by itself.
    const asked = { ...given, LUMEN_BACKGROUND: '1' };
    const base = { folder, keychain, offline: true };
    assert.equal(surroundings(base, asked).LUMEN_BACKGROUND, undefined);
    assert.equal(
      surroundings({ ...base, works: true }, given).LUMEN_BACKGROUND,
      '1'
    );
    assert.doesNotMatch(env.PATH ?? '', /evil/);
    assert.doesNotMatch(
      Object.keys(env).join(' '),
      /NODE_|ELECTRON|DYLD|LD_|API_KEY/
    );
    if (process.platform !== 'win32')
      assert.equal(env.HOME, keychain ? given.HOME : folder);
  }
});

test('names that change a program or open an account are left out', () => {
  for (const name of [
    ...['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'BUN_BE_BUN', 'LUMEN_HOME'],
    ...['node_options', 'Lumen_Home', 'OPENAI_API_KEY', 'GITHUB_TOKEN'],
    ...['CLIENT_SECRET', 'DB_PASSWORD', 'api_key'],
  ])
    assert.equal(isLeftOut(name), true, name);
  for (const name of [
    ...['PATH', 'SystemRoot', 'ProgramFiles(x86)', 'PSModulePath', 'TEMP'],
    ...['MY_NODE_OPTIONS', 'BUNDLE', 'KEY', 'KEY_FILE', 'TOKEN_NAME'],
  ])
    assert.equal(isLeftOut(name), false, name);
});

test(
  'the first program does not make the engine run files',
  noWindows,
  async (t) => {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t),
    });
    const { value } = await ask(await engine.ready, 'meta');
    assert.equal(value.env.BUN_BE_BUN, undefined);
    assert.equal(value.env.LUMEN_KEYCHAIN, 'off');
    assert.equal(value.env.LUMEN_OFFLINE, '1');
    await engine.stop();
  }
);

test('samples come with the app, once', noWindows, async (t) => {
  const folder = aFolder(t);
  const program = aProgram(t);
  const samples = join(dirname(program), 'samples');
  const name = `${'a'.repeat(64)}.zip`;
  mkdirSync(samples);
  for (const file of [name, 'readme.txt'])
    writeFileSync(join(samples, file), 'made up');
  const there = join(folder, 'data/sample-packs');
  const run = async () => {
    const engine = await anEngine(t, { folder, program });
    await engine.ready;
    await engine.stop();
  };
  await run();
  assert.deepEqual(readdirSync(there), [name]);
  // Somebody removed it, so it stays away.
  rmSync(join(there, name));
  await run();
  assert.deepEqual(readdirSync(there), []);
});

test('the port stays, unless another program has it', async (t) => {
  const folder = aFolder(t);
  const port = await ownPort(folder);
  assert.ok(port >= 49_152);
  assert.equal(await ownPort(folder), port);
  const other = createServer().listen(port, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const next = await ownPort(folder);
  assert.notEqual(next, port);
  assert.equal(await ownPort(folder), next);
  // A port that somebody wrote there is not taken as it is.
  writeFileSync(join(folder, 'port'), '4747');
  assert.notEqual(await ownPort(folder), 4747);
  assert.equal(existsSync(join(folder, 'port.new')), false);
});

test('the port is written into its own file only', noWindows, async (t) => {
  const folder = aFolder(t);
  const elsewhere = join(aFolder(t), 'made-up.txt');
  writeFileSync(elsewhere, 'made up');
  for (const name of ['port', 'port.new'])
    symlinkSync(elsewhere, join(folder, name));
  const port = await ownPort(folder);
  assert.equal(readFileSync(elsewhere, 'utf8'), 'made up');
  assert.equal(await ownPort(folder), port);
});
