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
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');

const DONE = { ok: true, value: null };
const REFUSED = { ok: false, why: 'failed' };

/** The real view of the pages. Nobody clicks in it: they click in the bar. */
async function aHome(place = '/home') {
  const added: unknown[] = [];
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
          names: ['home.add', 'home.done'],
          afterClick: ['home.add', 'home.done'],
          run(name, value) {
            added.push([name, value]);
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
  await view.show(place);
  const from = { senderFrame: contents.mainFrame };
  const call = (name: string, value: unknown = 'task') =>
    contents.ipc.handlers.get('pages:own')?.(from, name, value);
  /** The page answers the app that it has saved, or that it could not. */
  const saved = (isSaved: boolean) =>
    contents.ipc.emit(
      'pages:saved',
      from,
      contents.last.get('pages:save')?.[0],
      isSaved
    );
  return { added, call, contents, saved, view };
}

test('a click in the bar is enough to save the half-typed task, once', async () => {
  const { added, call, saved, view } = await aHome();
  const isSaved = view.save();
  // Only this one name.
  assert.deepEqual(await call('home.done'), REFUSED);
  assert.deepEqual(await call('home.add'), DONE);
  assert.deepEqual(await call('home.add', 'another'), REFUSED);
  saved(true);
  assert.equal(await isSaved, true);
  assert.deepEqual(added, [['home.add', 'task']]);
});

test('without a save that the app has begun, a task still needs a click', async () => {
  const { added, call, contents, saved, view } = await aHome();
  assert.deepEqual(await call('home.add'), REFUSED);
  const first = view.save();
  saved(true);
  assert.equal(await first, true);
  // The save is over, and the page didn't need it.
  assert.deepEqual(await call('home.add'), REFUSED);
  // An update that nobody asked for sends nothing that is half typed.
  const update = view.save(true);
  assert.deepEqual(await call('home.add'), REFUSED);
  saved(true);
  assert.equal(await update, true);
  assert.deepEqual(added, []);
  contents.emit('before-mouse-event', {}, { type: 'mouseDown' });
  assert.deepEqual(await call('home.add'), DONE);
});

test('no other page and no later document gets the save of Home', async () => {
  const notes = await aHome('/notes');
  void notes.view.save();
  assert.deepEqual(await notes.call('home.add'), REFUSED);
  notes.saved(true);
  const { added, call, contents, view } = await aHome();
  const isSaved = view.save();
  contents.emit('did-start-navigation', { isMainFrame: true });
  contents.emit('did-navigate', {}, contents.url);
  assert.deepEqual(await call('home.add'), REFUSED);
  contents.ipc.emit(
    'pages:saved',
    { senderFrame: contents.mainFrame },
    contents.last.get('pages:save')?.[0],
    false
  );
  assert.equal(await isSaved, false);
  assert.deepEqual(added, []);
});
