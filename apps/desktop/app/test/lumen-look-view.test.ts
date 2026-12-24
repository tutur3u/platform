import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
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
