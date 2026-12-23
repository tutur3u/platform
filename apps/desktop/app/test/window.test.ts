import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { PendingLogin } from '../src/main/oauth.ts';
import { stringsFor } from '../src/main/strings.ts';
import { type FakeContents, seen, signIn } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createAppWindow } = await import('../src/main/window.ts');
const { hardenSession } = await import('../src/main/session.ts');

const at = (path: string) => `https://tuturuuu.com${path}`;
const launch = (path: string) => at(`${path}?source=sidebar-apps`);

async function openWindow(t: test.TestContext, start = at('/personal')) {
  seen.contents.length = 0;
  seen.questions = 0;
  seen.answer = 1;
  const text = stringsFor('en');
  const app = createAppWindow({
    locale: 'en',
    text,
    pendingLogin: new PendingLogin(),
    initialUrl: start,
  });
  t.after(() => {
    app.window.destroy();
    for (const contents of seen.contents) contents.close();
  });
  await signIn('anna');
  /** The web pages in the order they opened. */
  const page = (index: number) => {
    const found = seen.contents.filter(({ url }) => !url.startsWith('data:'));
    assert.ok(found[index], `page ${index}`);
    return found[index];
  };
  await page(0).draw();
  return { app, page, text };
}

/** Lets a load that has started arrive. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

const real = (contents: FakeContents) =>
  contents as unknown as Electron.WebContents;

test('no page may take the keyboard by loading', async (t) => {
  const { page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  const focused = page(0).focused;
  assert.equal(page(0).preferences.focusOnNavigation, false);
  assert.equal(page(1).preferences.focusOnNavigation, false);
  assert.equal(page(1).focused, 0);
  await page(1).draw();
  assert.equal(page(1).focused, 1);
  assert.equal(page(0).focused, focused);
});

test('a reload asks about unsaved text while the pointer is on a link', async (t) => {
  const { app, page } = await openWindow(t);
  seen.answer = 0;
  page(0).emit('update-target-url', {}, launch('/drive/personal'));
  for (const [index, move] of [
    () => app.reload(),
    () => app.back(),
    () => app.open(at('/personal/settings')),
  ].entries()) {
    page(0).history = [at('/personal/a'), at('/personal')];
    page(0).unsaved = true;
    move();
    await tick();
    assert.equal(seen.questions, index + 1);
    assert.equal(page(0).unsaved, true);
  }
  // A click on that link opens beside the page, so there is nothing to ask.
  page(0).click(launch('/drive/personal'));
  assert.equal(seen.questions, 3);
  assert.equal(page(0).unsaved, true);
  await tick();
  assert.equal(page(1).url, launch('/drive/personal'));
});

test('a workspace change asks about unsaved text in a page behind', async (t) => {
  const { app, page } = await openWindow(t, at('/wiki/w1/page'));
  page(0).unsaved = true;
  page(0).click(launch('/chat/w1'));
  await tick();
  await page(1).draw();
  assert.equal(seen.questions, 0);
  seen.answer = 0;
  page(1).click(at('/chat/w2'));
  // Most pages change their address once more while they start.
  page(1).emit('did-navigate-in-page', {}, at('/chat/w2/inbox'), true);
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, false);
  assert.equal(page(0).unsaved, true);
  assert.equal(await app.inFront(real(page(0))), true);
  assert.equal(await app.inFront(real(page(1))), false);
});

test('leaving the unsaved page closes it and keeps the new workspace', async (t) => {
  const { app, page } = await openWindow(t, at('/wiki/w1/page'));
  page(0).unsaved = true;
  page(0).click(launch('/chat/w1'));
  await tick();
  await page(1).draw();
  page(1).click(at('/chat/w2'));
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, true);
  assert.equal(await app.inFront(real(page(1))), true);
});

test('a busy page with unsaved text closes only once it can be asked', async (t) => {
  const { page } = await openWindow(t, at('/wiki/w1/page'));
  page(0).unsaved = true;
  page(0).click(launch('/chat/w1'));
  await tick();
  await page(1).draw();
  page(0).busy = true;
  page(1).click(at('/chat/w2'));
  await tick();
  assert.equal(page(0).destroyed, false);
  assert.equal(seen.questions, 0);
  seen.answer = 0;
  page(0).busy = false;
  page(0).ipc.emit('page:answering');
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, false);
});

test('the window closes without an error while another app loads', async (t) => {
  const { app, page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  const loading = page(1);
  // The page in front goes first; the busy one answers later.
  const close = loading.close.bind(loading);
  loading.close = () => {};
  app.window.close();
  await tick();
  assert.equal(page(0).destroyed, true);
  app.window.emit('focus');
  app.window.emit('resize');
  close();
  assert.equal(app.window.isDestroyed(), true);
});

test('a page may close just before it is shown', async (t) => {
  const { page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  page(1).ipc.emit('page:drawn', {}, null);
  await tick();
  page(1).close();
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(page(1).destroyed, true);
});

test('camera and microphone only for the page in front', async (t) => {
  const { app, page, text } = await openWindow(t);
  type Answer = (allowed: boolean) => void;
  let request = (..._args: unknown[]) => {};
  const target = {
    setPermissionCheckHandler() {},
    setPermissionRequestHandler(handler: typeof request) {
      request = handler;
    },
    setDevicePermissionHandler() {},
  };
  hardenSession(target as unknown as Electron.Session, text, app);
  const answers: boolean[] = [];
  const ask = (contents: FakeContents) => {
    const answer: Answer = (allowed) => answers.push(allowed);
    const details = { requestingUrl: contents.url, mediaTypes: ['audio'] };
    request(contents, 'media', answer, details);
    return tick();
  };
  page(0).click(launch('/meet/personal'));
  await tick();
  await ask(page(1));
  assert.deepEqual(answers, []);
  // Another app is chosen before Meet has drawn.
  page(0).click(launch('/drive/personal'));
  await tick();
  assert.equal(page(1).destroyed, true);
  assert.deepEqual(answers, [false]);

  page(0).click(launch('/meet/personal'));
  await tick();
  await ask(page(3));
  assert.deepEqual(answers, [false]);
  await page(3).draw();
  await tick();
  assert.deepEqual(answers, [false, true]);
});
