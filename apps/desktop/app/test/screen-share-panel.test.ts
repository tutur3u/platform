import assert from 'node:assert/strict';
import test from 'node:test';
import { stringsFor } from '../src/main/strings.ts';
import { capture } from './fake-capture.ts';
import { BrowserWindow, seen } from './fake-electron.ts';
// Also puts the made-up Electron in the place of the real one.
import { macOS, tick } from './share-help.ts';

const { openSharePanel } = await import('../src/main/screen-share/panel.ts');
macOS.windows = async () => '[]';

/** The panel over all apps, and a macOS that answers when the test says so. */
async function panel(t: test.TestContext, opens = true) {
  seen.screenAccess = 'granted';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const questions: (() => void)[] = [];
  capture.answer = () =>
    new Promise((resolve) => {
      questions.push(resolve);
    });
  const lock = new AbortController();
  const given = openSharePanel(
    null,
    stringsFor('en'),
    false,
    { sound: false, motion: false },
    lock.signal
  );
  const window = seen.windows.findLast((one) => one instanceof BrowserWindow)!;
  let shows = 0;
  window.show = () => {
    shows += 1;
  };
  const { ipc, last, mainFrame } = window.webContents;
  const event = { senderFrame: mainFrame };
  t.after(async () => {
    lock.abort();
    // Nothing stays open for the next test.
    for (const answer of questions) answer();
    await tick();
  });
  if (opens) window.webContents.emit('dom-ready');
  await tick();
  return {
    ...{ given, last, lock, questions, window },
    isLate: () => last.has('share-panel:late'),
    pictures: () => last.get('share-panel:pictures')?.[0] as unknown[] | null,
    shows: () => shows,
    async again() {
      last.delete('share-panel:late');
      ipc.emit('share-panel:again', event);
      await tick();
    },
    choose: (value: unknown) => ipc.emit('share-panel:done', event, value),
    async wait(ms: number) {
      t.mock.timers.tick(ms);
      await tick();
    },
  };
}

test('the panel is there before macOS has answered', async (t) => {
  const { pictures, questions, shows, wait } = await panel(t);
  assert.equal(shows(), 1);
  assert.equal(pictures(), undefined);
  questions[0]?.();
  await tick();
  assert.equal(pictures()?.length, 2);
  // New pictures come by themselves, and don't bring it to the front again.
  await wait(2_000);
  assert.equal(questions.length, 2);
  assert.equal(shows(), 1);
});

test('no answer is said, and an answer that is late still counts', async (t) => {
  const { isLate, pictures, questions, wait } = await panel(t);
  await wait(7_999);
  assert.equal(isLate(), false);
  await wait(1);
  assert.equal(isLate(), true);
  assert.equal(pictures(), undefined);
  questions[0]?.();
  await tick();
  assert.equal(pictures()?.length, 2);
});

test('a question that never ends holds up no other', async (t) => {
  const first = await panel(t);
  await first.wait(8_000);
  await first.again();
  assert.equal(first.questions.length, 2);
  first.questions[1]?.();
  await tick();
  assert.equal(first.pictures()?.length, 2);
  // The first answer, older than what is drawn, changes nothing.
  first.last.delete('share-panel:pictures');
  first.questions[0]?.();
  await tick();
  assert.equal(first.pictures(), undefined);
  await first.wait(2_000);
  assert.equal(first.questions.length, 3);
});

test('a panel opened after one that got no answer asks again', async (t) => {
  const first = await panel(t);
  first.choose(null);
  assert.equal(await first.given, null);
  t.mock.timers.reset();
  const second = await panel(t);
  assert.equal(second.questions.length, 1);
  second.questions[0]?.();
  await tick();
  assert.equal(second.pictures()?.length, 2);
});

test('only so many questions stay open, and the message still comes', async (t) => {
  const { again, isLate, pictures, questions, wait } = await panel(t);
  for (let press = 0; press < 8; press += 1) {
    await wait(8_000);
    assert.equal(isLate(), true);
    await again();
  }
  assert.equal(questions.length, 5);
  questions[4]?.();
  await tick();
  assert.equal(pictures()?.length, 2);
});

test('pictures that are there stay while the next ones are late', async (t) => {
  const { choose, given, isLate, pictures, questions, wait } = await panel(t);
  questions[0]?.();
  await tick();
  await wait(2_000);
  await wait(8_000);
  assert.equal(isLate(), false);
  assert.equal(pictures()?.length, 2);
  assert.equal(questions.length, 3);
  choose({ id: 'window:7:0' });
  assert.equal(((await given) as { id: string } | null)?.id, 'window:7:0');
});

test('without the permission it says so, also when macOS is silent', async (t) => {
  const { isLate, pictures, wait } = await panel(t);
  seen.screenAccess = 'denied';
  await wait(8_000);
  assert.equal(pictures(), null);
  assert.equal(isLate(), false);
});

test('a slow page keeps its time, and one that never loads ends', async (t) => {
  const slow = await panel(t, false);
  await slow.wait(19_999);
  assert.equal(slow.window.destroyed, false);
  slow.window.webContents.emit('dom-ready');
  await tick();
  assert.equal(slow.shows(), 1);
  await slow.wait(7_999);
  assert.equal(slow.window.destroyed, false);
  slow.window.webContents.emit('render-process-gone');
  assert.equal(await slow.given, 'failed');
  t.mock.timers.reset();
  const never = await panel(t, false);
  await never.wait(20_000);
  assert.equal(await never.given, 'failed');
  assert.equal(never.window.destroyed, true);
  t.mock.timers.reset();
  const locked = await panel(t);
  locked.lock.abort();
  assert.equal(await locked.given, null);
});
