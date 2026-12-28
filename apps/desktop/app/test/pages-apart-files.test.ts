import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { APART_APPS } from '../src/shared/apps/apart.ts';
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

/** Of a file that a page offers. The last three are none. */
const FILES = ['png', 'jpg', 'webp', 'vcf', 'json', 'md'];
const NO_FILES = ['pdf', 'MD', ['md']];

const refused = { ok: false, why: 'failed' };
const saved = { ok: true, value: 'saveFile' };
const soon = () => new Promise((resolve) => setImmediate(resolve));

/** The view at this place, and what a page in it may hand over to be saved. */
async function at(place: string) {
  const reached: string[] = [];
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
          names: ['saveFile'],
          run(name) {
            reached.push(name);
            return { ok: true, value: name };
          },
        },
      ],
      () => true,
      // The limit for a script gone wild is tested elsewhere.
      (
        (now) => () =>
          (now += 1_000)
      )(0)
    ),
    leaves: () => true,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  // The page saves when it is asked to, and another app gets a new document.
  const send = contents.send.bind(contents);
  contents.send = (channel, ...values) => {
    send(channel, ...values);
    if (channel !== 'pages:save') return;
    const from = { senderFrame: contents.mainFrame };
    setImmediate(() => contents.ipc.emit('pages:saved', from, values[0], true));
  };
  contents.reload = () => {
    contents.emit('did-start-navigation', { isMainFrame: true });
    contents.emit('did-navigate', {}, contents.url);
  };
  await view.show(place);
  return {
    contents,
    reached,
    save: (value: unknown) =>
      contents.ipc.handlers.get('pages:own')?.(
        { senderFrame: contents.mainFrame },
        'saveFile',
        value
      ),
    /** The page changes its own address, as a link or a script does. */
    goes(to: string) {
      contents.url = `${PAGES_ORIGIN}/#${to}`;
      contents.mainFrame.url = contents.url;
      contents.emit('did-navigate-in-page', {}, contents.url, true);
    },
  };
}

test('of the pages that stand alone, only Docs saves a file, and only Markdown', async () => {
  for (const app of APART_APPS) {
    const { save } = await at(`/${app}/one`);
    for (const kind of [...FILES, ...NO_FILES]) {
      const isMine = app === 'docs' && kind === 'md';
      assert.deepEqual(
        await save({ kind }),
        isMine ? saved : refused,
        `${app} ${String(kind)}`
      );
    }
  }
});

test('the other pages still save every kind of file', async () => {
  for (const place of ['/tools/qr', '/contacts', '/notes', '/chat']) {
    const { save } = await at(place);
    for (const kind of FILES)
      assert.deepEqual(await save({ kind }), saved, `${place} ${kind}`);
  }
});

test('a page of Docs that has given way to another app saves nothing', async () => {
  const { save, contents, goes, reached } = await at('/docs/one');
  const file = { name: 'A', kind: 'md', bytes: new Uint8Array() };
  assert.deepEqual(await save(file), saved);
  goes('/sheets');
  await soon();
  await soon();
  contents.emit('did-finish-load');
  assert.deepEqual(await save(file), refused);
  assert.equal(reached.length, 1);
});
