import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { type FakeContents, own, seen, session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

/** The view, with one call of the app that says what reached it. */
async function aView() {
  const reached: unknown[] = [];
  /** Calls that wait, each with what ends it. It says whether it still counts. */
  const waiting: (() => void)[] = [];
  const stayed: boolean[] = [];
  const view = createPagesView({
    kind: 'apps',
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls(
      [
        {
          names: ['chat.list'],
          run(_name, value) {
            reached.push(value);
            return { ok: true, value: 'here' };
          },
        },
        {
          names: ['records.save', 'records.list'],
          inPlace: ['records.save'],
          async run(_name, _value, isCurrent) {
            await new Promise<void>((resolve) => void waiting.push(resolve));
            stayed.push(isCurrent());
            return { ok: true, value: null };
          },
        },
      ],
      () => true
    ),
    leaves: () => true,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  await view.show('/chat/records');
  const app = (senderFrame: object | null, name = 'chat.list') =>
    contents.ipc.handlers.get('pages:own')?.({ senderFrame }, name, 'mine');
  const lumen = (senderFrame: object | null) =>
    contents.ipc.handlers.get('pages:call')?.({ senderFrame }, 1, 'meta', {});
  return { app, contents, lumen, reached, stayed, waiting };
}

const refused = { ok: false, why: 'failed' };
const cancelled = { ok: false, status: 0, code: 'cancelled' };

test('only the page itself reaches the app, and only by a name of the list', async () => {
  const { app, contents, lumen, reached } = await aView();
  assert.deepEqual(await app(contents.mainFrame), { ok: true, value: 'here' });
  assert.deepEqual(reached, ['mine']);
  assert.deepEqual(await app(contents.mainFrame, 'chat.other'), refused);
  // With the page itself, the call gets as far as the missing engine.
  assert.notDeepEqual(await lumen(contents.mainFrame), cancelled);
  // A frame inside it with the same address, and a frame that is gone.
  for (const frame of [{ url: `${PAGES_ORIGIN}/` }, null]) {
    assert.deepEqual(await app(frame), refused);
    assert.deepEqual(await lumen(frame), cancelled);
  }
  assert.deepEqual(reached, ['mine']);
});

test('a change ends once its place is left or the app was locked', async () => {
  const { app, contents, stayed, waiting } = await aView();
  const { mainFrame } = contents;
  const url = mainFrame.url;
  const during = async (name: string, what: () => void) => {
    const answer = app(mainFrame, name);
    what();
    waiting.pop()?.();
    await answer;
    return stayed.pop();
  };
  const leave = () => {
    mainFrame.url = `${PAGES_ORIGIN}/#/chat`;
    contents.emit('did-navigate-in-page', {}, mainFrame.url, true);
    mainFrame.url = url;
  };
  const lock = () => {
    setLocked(true);
    setLocked(false);
  };
  assert.equal(await during('records.save', () => {}), true);
  assert.equal(await during('records.save', leave), false);
  assert.equal(await during('records.save', lock), false);
  // The next one begins anew, and reading may go on.
  assert.equal(await during('records.save', () => {}), true);
  assert.equal(await during('records.list', leave), true);
});

test('the page can’t write a file by itself', async () => {
  const { contents } = await aView();
  const { disableBlinkFeatures } = contents.preferences;
  assert.equal(disableBlinkFeatures, 'FileSystemAccessLocal');
});

test('a web page in the same view would reach nothing', async () => {
  const { app, contents, lumen, reached } = await aView();
  // The address of the frame is asked again at every call.
  contents.mainFrame.url = 'https://tuturuuu.com/';
  assert.deepEqual(await app(contents.mainFrame), refused);
  assert.deepEqual(await lumen(contents.mainFrame), cancelled);
  // Also when the view as a whole has gone there.
  for (const url of [
    'https://tuturuuu.com/',
    `${PAGES_ORIGIN}.evil.example/`,
    'about:blank',
  ]) {
    contents.arrive(url);
    assert.deepEqual(await app(contents.mainFrame), refused, url);
    assert.deepEqual(await lumen(contents.mainFrame), cancelled, url);
  }
  assert.deepEqual(reached, []);
});

test('a view that was replaced reaches nothing', async () => {
  const first = await aView();
  const second = await aView();
  assert.deepEqual(await first.app(first.contents.mainFrame), refused);
  assert.deepEqual(await first.lumen(first.contents.mainFrame), cancelled);
  assert.deepEqual(first.reached, []);
  await second.app(second.contents.mainFrame);
  assert.deepEqual(second.reached, ['mine']);
});
