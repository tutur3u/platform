import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from './fake-electron.ts';
import test from 'node:test';
import { USUAL_LOCAL } from '../src/shared/choices/calls.ts';
import { type FakeContents, own as ownSession, seen } from './fake-electron.ts';
import { openWindow, tick } from './window-help.ts';

const PAGE = 'tuturuuu-app://this-mac/';

const cancelled = (details: object) =>
  new Promise((resolve) =>
    ownSession.webRequest.ask?.(details, (answer) =>
      resolve((answer as { cancel: boolean }).cancel)
    )
  );
/** What the page's side of the app gets for a call. */
const call = (
  contents: FakeContents,
  senderFrame: object | null,
  name = 'state'
) => contents.ipc.handlers.get('this-mac:call')?.({ senderFrame }, name, {});

test('only the page itself is answered, and only at its address', async (t) => {
  const { own, page, press } = await openWindow(t);
  press('mac');
  await tick();
  const [screens] = own();
  assert.ok(screens);
  const refused = { ok: false, why: 'failed' };
  assert.deepEqual(await call(screens, screens.mainFrame), {
    ok: true,
    value: {
      ...{ signedIn: true, screen: 'home', note: { is: 'stays' } },
      choices: USUAL_LOCAL,
    },
  });
  // A frame inside it, a frame that is gone, and another address.
  assert.deepEqual(await call(screens, { url: PAGE }), refused);
  assert.deepEqual(await call(screens, null), refused);
  screens.mainFrame.url = 'https://tuturuuu.com/';
  assert.deepEqual(await call(screens, screens.mainFrame), refused);
  // A website has nobody to ask.
  assert.equal(page(0).ipc.handlers.size, 0);
});

test('the screens load their own files and nothing else', async (t) => {
  const { own, page } = await openWindow(t);
  const [screens] = own();
  assert.ok(screens);
  const from = (frame: object, resourceType: string, url: string) =>
    cancelled({ frame, resourceType, url });
  const { mainFrame } = screens;
  assert.equal(await from(mainFrame, 'mainFrame', PAGE), false);
  for (const kind of ['script', 'stylesheet', 'font'])
    assert.equal(await from(mainFrame, kind, `${PAGE}start.js`), false);
  for (const [kind, url] of [
    ['mainFrame', `${PAGE}message`],
    ['mainFrame', 'https://tuturuuu.com/'],
    ['subFrame', PAGE],
    ['script', 'https://tuturuuu.com/x.js'],
    ['script', 'tuturuuu-app://this-mac.evil.example/start.js'],
    ['image', `${PAGE}start.js`],
    ['xhr', `${PAGE}start.js`],
    ['webSocket', 'wss://tuturuuu.com/'],
    ['ping', `${PAGE}start.js`],
  ] as const)
    assert.equal(await from(mainFrame, kind, url), true, `${kind} ${url}`);
  // Neither a frame inside it nor a website may read these files.
  assert.equal(await from({}, 'script', `${PAGE}start.js`), true);
  assert.equal(
    await from(page(0).mainFrame, 'script', `${PAGE}start.js`),
    true
  );
  assert.match(JSON.stringify(ownSession.proxy), /127\.0\.0\.1:1"/);

  const { allows } = ownSession;
  assert.equal(allows.check(), false);
  assert.equal(allows.device(), false);
  const asked: boolean[] = [];
  allows.request(null, 'media', (yes) => asked.push(yes));
  assert.deepEqual(asked, [false]);
  let stopped = false;
  ownSession.emit('will-download', {
    preventDefault: () => {
      stopped = true;
    },
  });
  assert.equal(stopped, true);
});

test('the screens cannot be led away, and no website gets their side', async (t) => {
  const { own, page, press } = await openWindow(t, null, undefined, null);
  press('chat');
  await tick();
  const views = own();
  assert.equal(views.length, 2);
  for (const contents of views) {
    for (const name of [
      'will-navigate',
      'will-frame-navigate',
      'will-redirect',
      'will-attach-webview',
    ]) {
      let stopped = false;
      contents.emit(name, {
        url: 'https://evil.example/',
        preventDefault: () => {
          stopped = true;
        },
      });
      assert.equal(stopped, true, name);
    }
    assert.deepEqual(contents.newWindow(), { action: 'deny' });
    assert.equal(contents.webRtcPolicy, 'disable_non_proxied_udp');
    const { preferences } = contents;
    assert.equal(preferences.sandbox, true);
    assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.nodeIntegration, false);
    assert.equal(preferences.webviewTag, false);
    assert.match(String(preferences.preload), /this-mac(?:-message)?\.cjs$/);
  }
  press('user');
  await tick();
  assert.match(String(page(0).preferences.preload), /\/preload\.cjs$/);
  assert.notEqual(page(0).preferences.session, ownSession);
  // The website's own side of the app knows no word of the planner.
  const others = ['preload.cts', 'webrtc-guard.cts', 'bar.cts', 'profile.cts'];
  for (const name of others)
    assert.doesNotMatch(
      readFileSync(new URL(`../src/preload/${name}`, import.meta.url), 'utf8'),
      /this-mac/,
      name
    );
  assert.ok(seen.contents.length >= 4);
});

test('a local layout save across lock and unlock cannot write or return late data', async (t) => {
  const { setLocked } = await import('../src/main/lock/state.ts');
  const folder = mkdtempSync(join(tmpdir(), 'local-home-'));
  t.after(() => {
    setLocked(false);
    rmSync(folder, { recursive: true, force: true });
  });
  t.mock.method(app, 'getPath', () => folder);
  const { own, press, mac } = await openWindow(t);
  press('mac');
  await tick();
  const [screens] = own();
  assert.ok(screens);
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  mac.chain.keychain.encryptStringAsync = async () => {
    started.resolve();
    await resume.promise;
    return Buffer.from('late');
  };
  const request = screens.ipc.handlers.get('this-mac:call')?.(
    { senderFrame: screens.mainFrame },
    'customizeHome',
    { revision: 'new', layout: [] }
  );
  assert.ok(request);
  await Promise.race([
    started.promise,
    Promise.resolve(request).then(() => assert.fail('save ended early')),
  ]);
  setLocked(true);
  setLocked(false);
  resume.resolve();
  assert.deepEqual(await request, { ok: false, why: 'failed' });
  assert.equal(
    readdirSync(folder).some((name) => name.startsWith('home-layout-')),
    false
  );
});

for (const success of [false, true]) {
  test(`sidebar waits for the local Home write, success=${success}`, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'home-sidebar-'));
    t.after(() => {
      rmSync(folder, { recursive: true, force: true });
    });
    t.mock.method(app, 'getPath', () => folder);
    const { own, press, mac } = await openWindow(t);
    press('mac');
    await tick();
    const [screens] = own();
    assert.ok(screens);
    const screen = async () =>
      (
        (await call(screens, screens.mainFrame)) as {
          value: { screen: string };
        }
      ).value.screen;
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    mac.chain.keychain.encryptStringAsync = async () => {
      started.resolve();
      await resume.promise;
      if (!success) throw new Error('refused');
      return Buffer.from('sealed');
    };
    const request = screens.ipc.handlers.get('this-mac:call')?.(
      { senderFrame: screens.mainFrame },
      'customizeHome',
      { revision: 'new', layout: [] }
    );
    assert.ok(request);
    await Promise.race([
      started.promise,
      Promise.resolve(request).then(() => assert.fail('save ended early')),
    ]);
    press('calendar');
    await tick();
    assert.equal(await screen(), 'home');
    resume.resolve();
    assert.equal(((await request) as { ok: boolean }).ok, success);
    await tick();
    assert.equal(await screen(), success ? 'calendar' : 'home');
    if (!success) {
      const read = (await call(screens, screens.mainFrame, 'homeLayout')) as {
        ok: boolean;
      };
      assert.ok(read.ok);
      press('calendar');
      await tick();
      assert.equal(await screen(), 'calendar');
    }
  });
}
