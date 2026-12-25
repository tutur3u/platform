import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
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
import { aboutText, type MenuActions, menuTemplate } from '../src/main/menu.ts';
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
  assert.equal(PRODUCT_NAME, 'Tuturuuu');
  assert.equal(BUNDLE_ID, 'com.tuturuuu.desktop');
  const builder = readJson('../packaging/electron-builder.json');
  assert.equal(builder.appId, BUNDLE_ID);
  assert.equal(builder.productName, PRODUCT_NAME);
  assert.deepEqual(builder.protocols[0].schemes, [PROTOCOL_SCHEME]);
  assert.equal(readJson('../package.json').productName, PRODUCT_NAME);
});

// Changing any of these signs everyone out, because the session is stored under them.
test('an update keeps the place where the sign-in is stored', () => {
  assert.equal(SESSION_PARTITION, 'persist:tuturuuu-desktop');
  assert.equal(DATA_NAME, 'Tuturuuu Desktop');
  assert.equal(BUNDLE_ID, 'com.tuturuuu.desktop');
  assert.ok(isFirstPartyUrl(START_URL));
});

test('websites see one browser name, whatever the app is called', () => {
  assert.equal(
    browserName('Mozilla/5.0 (X) Tuturuuu/1.0.0 Chrome/156.0.0.0'),
    'Mozilla/5.0 (X) TuturuuuDesktop/1.0.0 Chrome/156.0.0.0'
  );
});

test('About names the channel and Lumen, whose version is the one packed', () => {
  const { version } = readJson('../packaging/engine.json');
  const about = (locale: string, product: string, hasLumen = true) =>
    aboutText(stringsFor(locale), product, hasLumen);
  assert.equal(about('en', 'Tuturuuu'), `Channel: Stable\nLumen ${version}`);
  assert.equal(about('vi', 'Tuturuuu', false), 'Kênh: Ổn định');
  assert.equal(about('en', 'Tuturuuu (Nightly)', false), 'Channel: Nightly');
});

test('the Lumen packed notices when its database is lost', () => {
  const { version } = readJson('../packaging/engine.json');
  // An older one begins empty without a word, and the app can't tell.
  const order = version.localeCompare('0.7.1', 'en', { numeric: true });
  assert.ok(order >= 0, `Lumen ${version} is older than 0.7.1`);
});

test('the Go menu opens each app, also those not in the bar, and each history action', () => {
  const calls: string[] = [];
  const actions: MenuActions = {
    withDesk: () => calls.push('planner'),
    hasLumen: true,
    fromLumen: () => calls.push('from Lumen'),
    isChoosing: false,
    restart: null,
    reminds: { get: () => true, set: () => {} },
    open: (app) => calls.push(app),
    back: () => calls.push('back'),
    forward: () => calls.push('forward'),
    reload: () => calls.push('reload'),
  };
  const itemsOf = (given: MenuActions) =>
    menuTemplate(stringsFor('en'), messageText('en'), given).flatMap(
      ({ submenu }) => (Array.isArray(submenu) ? submenu : [])
    );
  const items = itemsOf(actions);
  for (const item of items)
    (item.click as unknown as (item: object) => void)?.({ checked: true });
  assert.deepEqual(calls, [
    // Export and import; then open another, go back, empty the trash, delete.
    ...Array(2).fill('planner'),
    'from Lumen',
    ...Array(4).fill('planner'),
    'reload',
    'back',
    'forward',
    'mac',
    'lumen',
    ...BAR_APPS,
  ]);
  const accelerators = items.flatMap(({ accelerator }) => accelerator ?? []);
  assert.equal(new Set(accelerators).size, accelerators.length);

  const labels = itemsOf({ ...actions, fromLumen: null }).map((i) => i.label);
  assert.ok(!labels.some((label) => label?.startsWith('Copy data')));

  // While somebody chooses how to start, only the look of the page can change.
  assert.ok(items.every(({ enabled }) => enabled !== false));
  const open = itemsOf({ ...actions, isChoosing: true })
    .filter(({ enabled, role, type }) => enabled !== false && !role && !type)
    .map(({ label }) => label);
  assert.deepEqual(open, ['Reload']);
});

test('the menu of the app offers a restart once an update is ready', () => {
  let restarts = 0;
  const appMenu = (locale: string, restart: MenuActions['restart']) => {
    const [first] = menuTemplate(
      stringsFor(locale),
      messageText('en'),
      {
        withDesk() {},
        hasLumen: false,
        fromLumen: null,
        isChoosing: true,
        restart,
        reminds: { get: () => true, set() {} },
        open() {},
        back() {},
        forward() {},
        reload() {},
      },
      true
    );
    assert.equal(first?.role, 'appMenu');
    return first.submenu as MenuItemConstructorOptions[] | undefined;
  };
  // macOS and Electron fill it in.
  assert.equal(appMenu('en', null), undefined);
  const items = appMenu('en', () => void (restarts += 1)) ?? [];
  assert.deepEqual(
    items.flatMap(({ role, label }) => role ?? label ?? []),
    [
      'about',
      'Restart to Update',
      'services',
      'hide',
      'hideOthers',
      'unhide',
      'quit',
    ]
  );
  const click = items[1]?.click as (() => void) | undefined;
  click?.();
  assert.equal(restarts, 1);
  const vietnamese = appMenu('vi', () => {})?.[1];
  assert.equal(vietnamese?.label, 'Khởi động lại để cập nhật');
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
  [
    'invalid-feed',
    {
      feedUrl:
        'https://github.com/tutur3u/platform/releases/download/desktop-nightly-latest/releases.json',
    },
  ],
  [
    'invalid-feed',
    {
      feedUrl:
        'https://github.com/tutur3u/platform/releases/download/desktop-preview-latest/releases.json',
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

test('a downloaded update is told once and waits for the app to quit', () => {
  let finish = () => {};
  let told = 0;
  const { backend, calls } = fakeBackend({
    on: (event: string, listener: (error: Error) => void) => {
      if (event === 'update-downloaded') finish = listener as () => void;
    },
  });
  const updater = createUpdater({
    ...feed,
    loadBackend: () => backend,
    ready: () => void (told += 1),
  });
  updater.check();
  updater.check();
  assert.equal(told, 0);
  finish();
  updater.check();
  assert.equal(told, 1);
  assert.deepEqual(calls.slice(1), ['check', 'check']);
  updater.install();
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
    failed: () => void seen.push('failed'),
    ready: () => void seen.push('ready'),
  });
  updater.check();
  finish();
  updater.check();
  assert.deepEqual(seen, ['[updater] still marked', 'failed']);
  assert.equal(calls.filter((call) => call === 'check').length, 1);
});

test('after a "no" to the password the updater rests until the next start', () => {
  const looksAfter = (code: number, domain: string) => {
    let fail = (_error: Error) => {};
    let faults = 0;
    const { backend, calls } = fakeBackend({
      on: (event: string, listener: (error: Error) => void) => {
        if (event === 'error') fail = listener;
      },
    });
    const updater = createUpdater({
      ...feed,
      loadBackend: () => backend,
      failed: () => void (faults += 1),
    });
    updater.check();
    fail(Object.assign(new Error('refused'), { code, domain }));
    updater.check();
    // The download page can still be offered.
    assert.equal(faults, 1);
    return calls.filter((call) => call === 'check').length;
  };
  // Cancelled, and no right password.
  assert.equal(looksAfter(-60006, 'NSOSStatusErrorDomain'), 1);
  assert.equal(looksAfter(-60005, 'NSOSStatusErrorDomain'), 1);
  // Any other fault, such as no connection, is tried again.
  assert.equal(looksAfter(-1009, 'NSURLErrorDomain'), 2);
  assert.equal(looksAfter(-60006, 'NSURLErrorDomain'), 2);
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
