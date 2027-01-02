import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BAR_APPS } from '../src/main/app-bar.ts';
import {
  BUNDLE_ID,
  browserName,
  DATA_NAME,
  PRODUCT_NAME,
  PROTOCOL_SCHEME,
  SESSION_PARTITION,
  START_URL,
  UPDATE_FEED_URL,
  UPDATE_RELEASES_URL,
} from '../src/main/config.ts';
import { type MenuActions, menuTemplate } from '../src/main/menu.ts';
import {
  offlinePageUrl,
  retryTarget,
  shouldShowOfflinePage,
} from '../src/main/offline.ts';
import { stringsFor } from '../src/main/strings.ts';
import { messageText } from '../src/main/this-mac/message-text.ts';
import { createUpdater, type UpdateBackend } from '../src/main/updater.ts';
import { isFirstPartyUrl } from '../src/main/url-policy.ts';

const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test('the package and the bundle carry the same identity as the code', () => {
  assert.equal(PRODUCT_NAME, 'Tuturuuu (Nightly)');
  assert.equal(BUNDLE_ID, 'com.tuturuuu.desktop.nightly');
  const builder = readJson('../packaging/electron-builder.json');
  assert.equal(builder.appId, BUNDLE_ID);
  assert.equal(builder.productName, PRODUCT_NAME);
  assert.deepEqual(builder.protocols[0].schemes, [PROTOCOL_SCHEME]);
  assert.equal(readJson('../package.json').productName, PRODUCT_NAME);
});

// Changing any of these signs everyone out, because the session is stored under them.
test('an update keeps the place where the sign-in is stored', () => {
  assert.equal(SESSION_PARTITION, 'persist:tuturuuu-desktop');
  assert.equal(DATA_NAME, 'Tuturuuu Nightly');
  assert.equal(BUNDLE_ID, 'com.tuturuuu.desktop.nightly');
  assert.ok(isFirstPartyUrl(START_URL));
});

test('websites see the same browser name as before the app was renamed', () => {
  assert.equal(
    browserName('Mozilla/5.0 (X) Tuturuuu(Nightly)/0.1.3 Chrome/156.0.0.0'),
    'Mozilla/5.0 (X) TuturuuuDesktopNightly/0.1.3 Chrome/156.0.0.0'
  );
});

test('the Go menu opens each app of the bar and each history action', () => {
  const calls: string[] = [];
  let lumenInFront = false;
  const actions: MenuActions = {
    withDesk: () => calls.push('planner'),
    hasLumen: true,
    hasPages: true,
    isChoosing: false,
    openInLumen(part, byKeys) {
      if (byKeys && !lumenInFront) return false;
      calls.push(`${part} ${byKeys}`);
      return true;
    },
    reminds: { get: () => true, set: () => {} },
    open: (app) => calls.push(app),
    back: () => calls.push('back'),
    forward: () => calls.push('forward'),
    reload: () => calls.push('reload'),
    lock: [],
    search(byKeys) {
      calls.push(`search ${byKeys}`);
    },
  };
  const itemsOf = (given: MenuActions, isMac = true) =>
    menuTemplate(stringsFor('en'), messageText('en'), given, isMac).flatMap(
      ({ submenu }) => (Array.isArray(submenu) ? submenu : [])
    );
  const items = itemsOf(actions);
  assert.equal(items[0]?.label, `About ${PRODUCT_NAME}`);
  assert.ok(items.every((item) => item.role !== 'about'));
  for (const state of [{ hasPages: false }, { isChoosing: true }]) {
    const about = itemsOf({ ...actions, ...state })[0];
    assert.equal(about?.enabled, false);
    assert.equal(about?.click, undefined);
    assert.equal(about?.role, undefined);
  }
  assert.ok(
    !itemsOf(actions, false).some((item) => item.label === items[0]?.label)
  );
  const vi = menuTemplate(stringsFor('vi'), messageText('vi'), actions, true);
  const submenu = vi[0]?.submenu;
  assert.ok(Array.isArray(submenu));
  assert.equal(submenu[0]?.label, `Giới thiệu ${PRODUCT_NAME}`);
  for (const item of items)
    (item.click as unknown as (item: object) => void)?.({ checked: true });
  assert.deepEqual(calls, [
    'about',
    'settings',
    // Export, import, open another, go back, empty the trash, delete.
    ...Array(6).fill('planner'),
    'reload',
    'back',
    'forward',
    'search false',
    'mac',
    'lumen',
    'settings false',
    'graph false',
    ...BAR_APPS,
  ]);
  // Elsewhere Settings stands in the first menu, and without pages nowhere.
  const labels = (given: MenuActions, isMac: boolean) =>
    itemsOf(given, isMac).filter(({ label }) => label === 'Settings…').length;
  assert.equal(labels(actions, false), 1);
  assert.equal(labels({ ...actions, hasPages: false }, true), 0);
  // Switched off, the search has no entry and no key.
  const off = itemsOf({ ...actions, search: null });
  assert.equal(off.length, items.length - 1);
  assert.ok(off.every(({ accelerator }) => accelerator !== 'CmdOrCtrl+K'));
  // The keys of Settings are for Lumen while Lumen is in front, and else for
  // the app. Without pages of the app only Lumen has them.
  const byKeys = (given: MenuActions, inFront: boolean) => {
    lumenInFront = inFront;
    const [item, more] = itemsOf(given).filter(
      ({ accelerator }) => accelerator === 'CmdOrCtrl+,'
    );
    assert.equal(more, undefined);
    calls.length = 0;
    (item?.click as unknown as (...given: unknown[]) => void)?.(null, null, {
      triggeredByAccelerator: true,
    });
    return calls.join();
  };
  assert.equal(byKeys(actions, true), 'settings true');
  assert.equal(byKeys(actions, false), 'settings');
  assert.equal(byKeys({ ...actions, hasPages: false }, true), 'settings true');
  assert.equal(byKeys({ ...actions, hasPages: false }, false), '');
  assert.equal(byKeys({ ...actions, openInLumen: null }, true), 'settings');
  const accelerators = items.flatMap(({ accelerator }) => accelerator ?? []);
  assert.equal(new Set(accelerators).size, accelerators.length);

  // While somebody chooses how to start, only the look of the page can change.
  assert.ok(items.every(({ enabled }) => enabled !== false));
  const open = itemsOf({ ...actions, isChoosing: true })
    .filter(({ enabled, role, type }) => enabled !== false && !role && !type)
    .map(({ label }) => label);
  assert.deepEqual(open, ['Reload', 'Actual Size', 'Zoom In', 'Zoom Out']);
});

test('no entry of the menu has the keys for a new chat or for the search in Chat', () => {
  const run = () => {};
  const entries = [true, false].flatMap((isMac) =>
    menuTemplate(
      stringsFor('en'),
      messageText('en'),
      {
        ...{ withDesk: run, hasLumen: true, hasPages: true, isChoosing: false },
        ...{ openInLumen: () => true, open: run, back: run, forward: run },
        ...{ reminds: { get: () => true, set: run }, reload: run, lock: [] },
        search: run,
      },
      isMac
    ).flatMap((menu) => [
      menu,
      ...(Array.isArray(menu.submenu) ? menu.submenu : []),
    ])
  );
  const keys = entries.flatMap(({ accelerator }) => accelerator ?? []);
  assert.ok(keys.includes('CmdOrCtrl+K'));
  for (const key of ['N', 'F'])
    assert.ok(!keys.includes(`CmdOrCtrl+${key}`), key);
});

test('only a failed main-frame load shows the offline page', () => {
  const failed = { errorCode: -106, isMainFrame: true };
  assert.ok(shouldShowOfflinePage(failed));
  assert.equal(shouldShowOfflinePage({ ...failed, isMainFrame: false }), false);
  assert.equal(shouldShowOfflinePage({ ...failed, errorCode: -3 }), false);
});

test('the offline page retries first-party addresses only', () => {
  assert.equal(
    retryTarget('https://tuturuuu.com/tasks'),
    'https://tuturuuu.com/tasks'
  );
  assert.equal(retryTarget('https://evil.example/'), 'https://tuturuuu.com/');
  assert.equal(retryTarget('javascript:alert(1)'), 'https://tuturuuu.com/');
});

test('the offline page has no script and escapes its address', () => {
  const page = decodeURIComponent(
    offlinePageUrl(`https://tuturuuu.com/?a=1&b="><script>x</script>`, 'vi-VN')
  );
  assert.match(page, /<html lang="vi">/);
  assert.match(page, /Thử lại/);
  assert.match(page, /\?a=1&amp;b=%22%3E%3Cscript%3E/);
  assert.doesNotMatch(page, /<script/i);
});

function fakeBackend(overrides: Partial<UpdateBackend> = {}) {
  const calls: string[] = [];
  const backend: UpdateBackend = {
    setFeedURL: ({ url, serverType }) =>
      void calls.push(`feed ${serverType} ${url}`),
    checkForUpdates: () => void calls.push('check'),
    quitAndInstall: () => void calls.push('install'),
    on: () => {},
    ...overrides,
  };
  return { backend, calls };
}

const feed = {
  feedUrl: UPDATE_FEED_URL,
  isPackaged: true,
  platform: 'darwin',
  unpacked: () => {},
  log: () => {},
};

for (const [status, options] of [
  ['no-feed', { feedUrl: null }],
  ['development', { isPackaged: false }],
  ['unsupported-platform', { platform: 'linux' }],
  ['invalid-feed', { feedUrl: 'https://updates.example/releases.json' }],
  ['invalid-feed', { feedUrl: UPDATE_RELEASES_URL.replace('https', 'http') }],
  ['invalid-feed', { feedUrl: `${UPDATE_FEED_URL}?channel=other` }],
  [
    'invalid-feed',
    { feedUrl: `${UPDATE_RELEASES_URL}x/../../lumen-latest/releases.json` },
  ],
  [
    'invalid-feed',
    {
      feedUrl:
        'https://github.com/tutur3u/platform/releases/download/lumen-latest/releases.json',
    },
  ],
  ['invalid-feed', { feedUrl: 'nonsense' }],
] as const)
  test(`updates stay off without loading the backend: ${status} ${JSON.stringify(options)}`, () => {
    const updater = createUpdater({
      ...feed,
      ...options,
      loadBackend: () => assert.fail('backend loaded'),
    });
    updater.check();
    assert.equal(updater.status, status);
  });

test('a packaged macOS build binds its feed', () => {
  const { backend, calls } = fakeBackend();
  const updater = createUpdater({ ...feed, loadBackend: () => backend });
  updater.check();
  assert.equal(updater.status, 'enabled');
  assert.deepEqual(calls, [`feed json ${UPDATE_FEED_URL}`, 'check']);
});

for (const code of [-60006, -60005]) {
  test(`declined macOS authorization (${code}) asks again only if the person wants it`, () => {
    let emit = (_error: Error) => {};
    let finish = () => {};
    const { backend, calls } = fakeBackend({
      on(event: string, listener: (error: Error) => void) {
        if (event === 'error') emit = listener;
        if (event === 'update-downloaded') finish = listener as () => void;
      },
    });
    const updater = createUpdater({ ...feed, loadBackend: () => backend });
    updater.check();
    emit(Object.assign(new Error(), { domain: 'NSOSStatusErrorDomain', code }));
    finish();
    updater.check();
    assert.deepEqual([updater.isDeclined, updater.isRefused], [true, false]);
    assert.equal(updater.now?.is, 'failed');
    assert.equal(updater.install(), false);
    assert.deepEqual(calls.slice(1), ['check']);
    updater.again();
    updater.check();
    finish();
    assert.equal(updater.now?.is, 'ready');
    assert.equal(updater.install(), true);
    assert.deepEqual(calls.slice(1), ['check', 'check', 'install']);
  });
}

test('a downloaded update waits for the app to quit', () => {
  let finish = () => {};
  const { backend, calls } = fakeBackend({
    on: (event: string, listener: (error: Error) => void) => {
      if (event === 'update-downloaded') finish = listener as () => void;
    },
  });
  const updater = createUpdater({ ...feed, loadBackend: () => backend });
  updater.check();
  updater.check();
  assert.equal(updater.install(), false);
  finish();
  updater.check();
  assert.deepEqual(calls.slice(1), ['check', 'check']);
  assert.equal(updater.install(), true);
  assert.equal(calls.at(-1), 'install');
});

test('an update that can not be made ready is neither offered nor asked for again', () => {
  let finish = () => {};
  const seen: string[] = [];
  const { backend, calls } = fakeBackend({
    on: (event: string, listener: (error: Error) => void) => {
      if (event === 'update-downloaded') finish = listener as () => void;
    },
  });
  const updater = createUpdater({
    ...feed,
    loadBackend: () => backend,
    log: (message) => void seen.push(message),
    unpacked: () => {
      throw new Error('still marked');
    },
    failed: (isFinal) => void seen.push(`failed ${isFinal}`),
  });
  updater.check();
  finish();
  updater.check();
  assert.deepEqual(seen, ['[updater] still marked', 'failed true']);
  assert.equal(updater.now?.is, 'failed');
  assert.equal(updater.install(), false);
  assert.equal(calls.filter((call) => call === 'check').length, 1);
});

test('an unsigned build keeps running when macOS refuses updates', () => {
  const fail = () => {
    throw new Error('Could not get code signature');
  };
  const messages: string[] = [];
  const log = (message: string) => void messages.push(message);
  const refusedFeed = createUpdater({
    ...feed,
    log,
    loadBackend: () => fakeBackend({ setFeedURL: fail }).backend,
  });
  refusedFeed.check();
  assert.equal(refusedFeed.status, 'unavailable');
  createUpdater({
    ...feed,
    log,
    loadBackend: () => fakeBackend({ checkForUpdates: fail }).backend,
  }).check();
  assert.equal(messages.length, 2);
});
