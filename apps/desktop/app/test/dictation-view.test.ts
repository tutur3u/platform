import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { Kind } from '../src/main/pages/view.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
// Settings and the search have sessions of their own, with other rules.
const others = session.fromPartition;
session.fromPartition = (name) =>
  name === 'persist:tuturuuu-pages' ? own : others(name);
const { createPagesView } = await import('../src/main/pages/view.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const { microphone } = await import('../src/main/dictation/microphone.ts');
const { isLocked, setLocked } = await import('../src/main/lock/state.ts');

const NAMES = ['state', 'download', 'cancel', 'remove', 'open', 'write'].map(
  (name) => `dictation.${name}`
);
const MODELS = NAMES.slice(0, 4);

async function at(t: TestContext, place: string, kind: Kind = 'apps') {
  let now = 0;
  /** What takes its time before the yes: the engine, or macOS and its question. */
  const wait = { for: Promise.resolve() };
  const view = createPagesView({
    ...{ kind, colour: '#ffffff', passing: false },
    bridge: {
      version: '0.7.0',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls(
      [
        {
          names: [...NAMES, 'dictation', 'dictation.later'],
          asks: ['dictation.open'],
          inPlace: ['dictation.open'],
          async run(name, _value, isCurrent, page) {
            if (name === 'dictation.open') {
              await wait.for;
              if (!isCurrent()) return { ok: false, why: 'failed' };
              microphone.allow(page);
            }
            return { ok: true, value: name };
          },
        },
      ],
      () => true,
      () => (now += 1_000)
    ),
    // Locked, the app answers for the person: stay.
    leaves: () => !isLocked(),
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  await view.show(place);
  t.after(() => {
    setLocked(false);
    return view.close();
  });
  const from = { senderFrame: contents.mainFrame };
  const ask = async (name: string) => {
    const answer = await contents.ipc.handlers.get('pages:own')?.(
      from,
      name,
      {}
    );
    return (answer as { ok: boolean }).ok;
  };
  /** The browser asks the session, as it does for `getUserMedia`. */
  const listen = (change: object = {}, who: unknown = contents) => {
    let answer = false;
    const details = {
      ...{ isMainFrame: true, mediaTypes: ['audio'] },
      requestingUrl: contents.mainFrame.url,
      ...change,
    };
    const decide = own.allows.request as unknown as (
      ...given: unknown[]
    ) => void;
    decide(who, 'media', (yes: boolean) => (answer = yes), details);
    return answer;
  };
  const closed = () => contents.ipc.emit('pages:quiet', from);
  return { ask, closed, contents, listen, view, wait };
}

test('only Chat reaches the microphone, and Settings only the models', async (t) => {
  const reached = async (place: string, kind?: Kind) => {
    const { ask } = await at(t, place, kind);
    const all: string[] = [];
    for (const name of [...NAMES, 'dictation', 'dictation.later'])
      if (await ask(name)) all.push(name);
    return all;
  };
  assert.deepEqual(await reached('/chat'), NAMES);
  assert.deepEqual(await reached('/settings/models', 'settings'), MODELS);
  assert.deepEqual(await reached('/settings/about', 'settings'), []);
  assert.deepEqual(await reached('/search', 'search'), []);
  for (const app of APP_IDS)
    if (app !== 'chat') assert.deepEqual(await reached(`/${app}`), [], app);
});

test('one press opens it once, for sound alone, in the page of Chat', async (t) => {
  const { ask, closed, listen } = await at(t, '/chat');
  assert.equal(listen(), false);
  await ask('dictation.open');
  assert.equal(listen({ mediaTypes: ['audio', 'video'] }), false);
  assert.equal(listen({ mediaTypes: ['video'] }), false);
  assert.equal(listen({ mediaTypes: [] }), false);
  assert.equal(listen({ isMainFrame: false }), false);
  assert.equal(listen({ requestingUrl: 'https://example.com/' }), false);
  assert.equal(listen({}, {}), false);
  assert.equal(listen(), true);
  assert.equal(listen(), false);
  closed();
  assert.equal(microphone.isWanted(), false);
});

test('a lock, Settings and another app end it, and a page that goes on is loaded again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, closed, contents, listen, view } = await at(t, '/chat');
  let loads = 0;
  contents.on('did-navigate', () => (loads += 1));
  const open = async () => {
    await ask('dictation.open');
    assert.equal(listen(), true);
  };
  const ends = [
    () => setLocked(true),
    () => view.setBehind(true),
    () => {
      contents.mainFrame.url = contents.mainFrame.url.replace('chat', 'tools');
      contents.emit('did-navigate-in-page', {}, contents.mainFrame.url, true);
    },
  ];
  for (const end of ends) {
    contents.mainFrame.url = contents.mainFrame.url.replace('tools', 'chat');
    setLocked(false);
    view.setBehind(false);
    await open();
    contents.told = [];
    end();
    assert.ok(contents.told.includes('pages:quiet'));
    closed();
    t.mock.timers.tick(1_000);
    assert.equal(loads, 0);
  }
  contents.mainFrame.url = contents.mainFrame.url.replace('tools', 'chat');
  await open();
  setLocked(true);
  t.mock.timers.tick(1_000);
  assert.equal(loads, 1);
  assert.equal(microphone.isWanted(), false);
});

test('a yes that nobody used is void after a lock', async (t) => {
  const { ask, listen } = await at(t, '/chat');
  await ask('dictation.open');
  setLocked(true);
  setLocked(false);
  assert.equal(listen(), false);
});

test('Settings that was there while the app still asked macOS ends the press', async (t) => {
  const { ask, listen, view, wait } = await at(t, '/chat');
  for (const isStillThere of [true, false]) {
    view.setBehind(false);
    const { promise, resolve } = Promise.withResolvers<void>();
    wait.for = promise;
    const asked = ask('dictation.open');
    view.setBehind(true);
    if (!isStillThere) view.setBehind(false);
    resolve();
    assert.equal(await asked, false);
    assert.equal(listen(), false);
    assert.equal(microphone.isWanted(), false);
  }
  await ask('dictation.open');
  assert.equal(listen(), true);
});

test('Settings between the yes and the question of the browser ends the press', async (t) => {
  const { ask, closed, contents, listen, view } = await at(t, '/chat');
  assert.equal(await ask('dictation.open'), true);
  contents.told = [];
  view.setBehind(true);
  assert.ok(contents.told.includes('pages:quiet'));
  assert.equal(listen(), false);
  // It was there only for a moment, and the yes is still used up.
  view.setBehind(false);
  assert.equal(listen(), false);
  closed();
  assert.equal(microphone.isWanted(), false);
});

test('a page behind Settings gets no sound, whatever was allowed before', async (t) => {
  const { ask, listen, view } = await at(t, '/chat');
  view.setBehind(true);
  const page = { project: null, isCurrent: () => true };
  microphone.allow(page);
  assert.equal(listen(), false);
  view.setBehind(false);
  assert.equal(await ask('dictation.open'), true);
  assert.equal(listen(), true);
});

test('unsaved text can not keep the microphone of a locked app open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, contents, listen } = await at(t, '/chat');
  await ask('dictation.open');
  assert.equal(listen(), true);
  contents.unsaved = true;
  setLocked(true);
  t.mock.timers.tick(1_000);
  assert.equal(contents.unsaved, false);
  assert.equal(microphone.isWanted(), false);
});

test('a page that can not be loaded again counts as listening until its process ends', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ask, contents, listen } = await at(t, '/chat');
  await ask('dictation.open');
  assert.equal(listen(), true);
  let ends = 0;
  Object.assign(contents, {
    reload() {},
    forcefullyCrashRenderer: () => (ends += 1),
  });
  setLocked(true);
  t.mock.timers.tick(1_000);
  assert.equal(microphone.isOn(), true);
  assert.equal(ends, 0);
  t.mock.timers.tick(1_000);
  assert.equal(ends, 1);
  contents.emit('render-process-gone');
  assert.equal(microphone.isWanted(), false);
});
