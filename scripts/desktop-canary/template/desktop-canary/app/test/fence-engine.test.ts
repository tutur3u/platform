import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startEngine } from '../src/main/lumen/engine.ts';
import { fence } from '../src/main/lumen/fence.ts';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

const withReal = {
  skip:
    REAL_ENGINE && process.platform === 'darwin'
      ? false
      : 'LUMEN_ENGINE names no program for a Mac',
  timeout: 300_000,
};

const OPEN = 'Library/Application Support/Other';
const CLOSED = '.lumen';

function aHome(t: test.TestContext): string {
  const home = join(realpathSync(aFolder(t)), 'home');
  for (const name of [join(OPEN, 'data'), join(CLOSED, 'data'), 'tmp'])
    mkdirSync(join(home, name), { recursive: true, mode: 0o700 });
  return home;
}

/** One start of the real engine on this folder. True: it opened its data. */
async function opens(
  t: test.TestContext,
  home: string,
  name: string,
  before: string[]
): Promise<boolean> {
  const program = REAL_ENGINE ?? '';
  const [first = '', ...rest] = [...before, program];
  const log = join(home, 'engine.log');
  const guardian = spawn(
    first,
    [...rest, 'desktop-guardian', '0', 'off', log],
    {
      cwd: '/',
      stdio: ['pipe', 'ignore', 'ignore'],
      env: {
        HOME: home,
        LUMEN_HOME: join(home, name, 'data'),
        LUMEN_OFFLINE: '1',
        TMPDIR: join(home, 'tmp'),
      },
    }
  );
  guardian.stdin.on('error', () => {});
  t.after(() => guardian.stdin.end());
  let isGone = false;
  const gone = once(guardian, 'exit').then(() => {
    isGone = true;
  });
  const note = join(home, name, 'data/lumen.pid');
  const isOpen = () =>
    existsSync(note) &&
    JSON.parse(readFileSync(note, 'utf8') || '{}').open === false;
  while (!isGone && !isOpen()) await sleep(50);
  const isThere = isOpen();
  guardian.stdin.end();
  await gone;
  return isThere;
}

test(
  'the real engine opens an open folder behind the fence, and no closed one',
  withReal,
  async (t) => {
    const home = aHome(t);
    const before = fence(true, [], [home]);
    assert.equal(await opens(t, home, OPEN, before), true);
    assert.equal(await opens(t, home, CLOSED, before), false);
    assert.deepEqual(readdirSync(join(home, CLOSED, 'data')), []);
    // Only the fence kept it out: the same folder is fine without it.
    assert.equal(await opens(t, home, CLOSED, []), true);
  }
);

test('the app starts the real engine behind the fence', withReal, async (t) => {
  const home = aHome(t);
  const mine = process.env.HOME;
  // The fence closes the folders of the home that this names.
  process.env.HOME = home;
  t.after(() => {
    process.env.HOME = mine;
  });
  const start = (name: string) =>
    startEngine({
      folder: join(home, name, 'app'),
      program: REAL_ENGINE ?? '',
      keychain: false,
      offline: true,
    });
  const works = await start(OPEN);
  t.after(() => works.stop());
  assert.ok((await works.ready).version);
  const held = await start(CLOSED);
  t.after(() => held.stop());
  await assert.rejects(held.ready);
  await held.gone;
  await works.stop();
  assert.deepEqual(readdirSync(join(home, CLOSED, 'app/data')), []);
});
