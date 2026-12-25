import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { allGone, FakeDownload } from './download-help.ts';
import {
  app,
  BaseWindow,
  dialog,
  type FakeContents,
  own,
  seen,
  session,
} from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createLumenView } = await import('../src/main/lumen/view.ts');

const secret = 'a'.repeat(43);
const APOLOGY = 'data:text/html,sorry';

/** A view, and an engine that answers when it is told to. */
async function aView(t: test.TestContext) {
  const view = createLumenView({
    colour: '#ffffff',
    passing: false,
    maySend: () => true,
    leaves: () => true,
    openLink() {},
    again() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  Object.assign(contents.navigationHistory, { clear() {} });
  const styles: string[] = [];
  Object.assign(contents, {
    insertCSS: async (css: string) => styles.push(css),
  });
  /** Where the page was at each request of the app. */
  const at: string[] = [];
  let answer = () => {};
  const told = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let ask = () => {};
  const asked = new Promise<void>((resolve) => {
    ask = resolve;
  });
  const server = createServer(async (request, response) => {
    at.push(`${request.method} ${contents.url}`);
    ask();
    await told;
    response.end('{}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  return { view, contents, styles, at, answer, asked, origin };
}

test('Lumen’s page loads after the look is set, and gets its style', async (t) => {
  const { view, contents, styles, at, answer, origin } = await aView(t);
  answer();
  assert.equal(await view.showLumen({ origin, secret }), true);
  assert.deepEqual(at, ['GET ', 'PATCH ']);
  assert.equal(contents.url, `${origin}/#token=${secret}`);
  contents.emit('dom-ready');
  assert.match(styles.join(), /--background: #/);
  assert.match(styles.join(), /#updates/);
});

test('Lumen’s page can only hand over a file, not write one', async (t) => {
  const { contents } = await aView(t);
  const { disableBlinkFeatures } = contents.preferences;
  assert.equal(disableBlinkFeatures, 'FileSystemAccessLocal');
});

test('a page that says why Lumen is not there is never replaced', async (t) => {
  const { view, contents, styles, answer, asked, origin } = await aView(t);
  const shown = view.showLumen({ origin, secret });
  await asked;
  view.showMessage(APOLOGY);
  answer();
  assert.equal(await shown, false);
  assert.equal(contents.url, APOLOGY);
  contents.emit('dom-ready');
  assert.deepEqual(styles, []);
});

test('nothing happens to a page that was closed in the meantime', async (t) => {
  const { view, contents, answer, asked, origin } = await aView(t);
  const shown = view.showLumen({ origin, secret });
  await asked;
  await view.close();
  answer();
  assert.equal(await shown, false);
  assert.equal(contents.url, '');
});

test('a page’s own download goes through the app’s save window, any other is refused', async (t) => {
  const { view, answer, origin } = await aView(t);
  answer();
  await view.showLumen({ origin, secret });
  for (const window of seen.windows) window.destroy();
  const window = new BaseWindow();
  t.after(() => window.destroy());
  const kept = temporary(t);
  const folder = temporary(t);
  const path = join(folder, 'report.csv');
  writeFileSync(path, 'older');
  t.mock.method(app, 'getPath', () => kept);
  const load = async (first: () => void, url = `blob:${origin}/1`) => {
    t.mock.method(dialog, 'showSaveDialog', async () => {
      first();
      return { canceled: false, filePath: path };
    });
    const download = new FakeDownload(url);
    own.emit('will-download', download.event, download.item);
    if (download.path) download.finish();
    await allGone(kept);
    return [download.stopped, readFileSync(path, 'utf8')];
  };
  const quit = () => void app.emit('before-quit');
  assert.deepEqual(await load(quit), [false, 'older']);
  const other = 'blob:https://tuturuuu.com/1';
  assert.deepEqual(await load(() => {}, other), [true, 'older']);
  assert.deepEqual(await load(() => {}), [false, 'new']);
  assert.deepEqual(readdirSync(folder), ['report.csv']);
});
