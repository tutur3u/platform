import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startAgain } from '../src/main/updates/again.ts';
import { temporary } from './this-mac-help.ts';

const isMac = process.platform === 'darwin';
const TEXT = { title: 'Tệp “A” didn’t open', body: 'Mở ứng dụng từ đó.' };
// Nothing in a name may be run or split.
const NAME = `The "App" 'x' $(exit 7) ; \\ *`;
const PATH = `/Applications/${NAME}.app`;

/**
 * An invented macOS. Each answer says what becomes of one request to open the
 * app: nothing, as when macOS still counts the ended app as running, an app that
 * ends at once, or one that stays.
 */
async function ask(
  t: test.TestContext,
  answers: ('nothing' | 'ends' | 'stays')[],
  { isOpen = false, hangs = false } = {}
) {
  const root = temporary(t);
  const program = join(root, 'Ứng dụng', NAME);
  const tool = (name: string, line: string) => {
    const path = join(root, name);
    // It hangs for a minute at most, and no longer than its folder is there.
    // So nothing stays behind, not even when the test itself is cut off.
    const rest =
      hangs && name === 'open'
        ? 'n=0; while [ -e "$0" ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done'
        : '';
    writeFileSync(path, `#!/bin/sh\n${line} >> "$0.said"\n${rest}\n`, {
      mode: 0o700,
    });
    return path;
  };
  const said = (name: string) => {
    const path = join(root, `${name}.said`);
    return existsSync(path)
      ? readFileSync(path, 'utf8').split('\n').slice(0, -1)
      : [];
  };
  const apps: ChildProcess[] = [];
  t.after(() => {
    for (const app of apps) app.kill();
  });
  // It waits for a text that never comes, under the name of the app.
  const start = () => {
    const app = spawn('/bin/cat', [], {
      argv0: program,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    apps.push(app);
    return app;
  };
  if (isOpen) start();
  const { execPath, args } = startAgain({ path: PATH, program }, TEXT, {
    open: tool('open', `printf '%s\\n' "$1"`),
    say: tool('say', `printf '%s\\n' "$@"`),
    pause: '0.3',
  });
  const again = spawn(execPath, args, { stdio: 'ignore' });
  t.after(() => again.kill());
  const ended = new Promise<number | null>((resolve) =>
    again.once('exit', resolve)
  );
  let isOver = false;
  void ended.then(() => {
    isOver = true;
  });
  let answered = 0;
  while (!isOver) {
    if (said('open').length > answered) {
      const answer = answers[answered];
      answered += 1;
      if (answer && answer !== 'nothing') {
        const app = start();
        if (answer === 'ends') setTimeout(() => app.kill(), 350);
      }
    }
    await sleep(10);
  }
  await sleep(500);
  const isLeft = execFileSync('/bin/ps', ['-axww', '-o', 'args='], {
    encoding: 'utf8',
  }).includes(`${join(root, 'open')} `);
  return {
    ...{ status: await ended, isLeft },
    ...{ opened: said('open'), told: said('say') },
  };
}

test('an app that starts is asked for once, and nobody is told', async (t) => {
  const { status, opened, told } = await ask(t, ['stays']);
  assert.deepEqual([status, opened, told], [0, [PATH], []]);
});

test('macOS is asked again while it counts the ended app as running', async (t) => {
  const { status, opened, told } = await ask(t, [
    'nothing',
    'nothing',
    'stays',
  ]);
  assert.deepEqual([status, told], [0, []]);
  assert.deepEqual(opened, [PATH, PATH, PATH]);
});

test(
  'an app that ends at once has not come back',
  { skip: !isMac },
  async (t) => {
    const { status, opened, told } = await ask(t, ['ends', 'stays']);
    assert.deepEqual([status, opened.length, told], [0, 2, []]);
  }
);

test('an app that the person opened meanwhile stays the only one', async (t) => {
  const { status, opened, told } = await ask(t, [], { isOpen: true });
  assert.deepEqual([status, opened, told], [0, [], []]);
});

test(
  'after six tries it ends, and the person hears once what to do',
  // The shell of Linux doesn't give a request up like the one of macOS.
  { timeout: 60_000, skip: !isMac },
  async (t) => {
    const answers = { hangs: true };
    const { status, opened, told, isLeft } = await ask(t, [], answers);
    assert.deepEqual([status, opened.length, isLeft], [0, 6, false]);
    assert.equal(told.filter((line) => line === TEXT.title).length, 1);
    assert.deepEqual(told.slice(-2), [TEXT.title, TEXT.body]);
  }
);
