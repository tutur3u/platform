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

test('the Go menu opens each app, also those not in the bar, and each history action', () => {
  const calls: string[] = [];
  const actions: MenuActions = {
    withDesk: () => calls.push('planner'),
    hasLumen: true,
    isChoosing: false,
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
    // Export, import, open another, go back, empty the trash, delete.
    ...Array(6).fill('planner'),
    'reload',
    'back',
    'forward',
    'mac',
    'lumen',
    ...BAR_APPS,
  ]);
  const accelerators = items.flatMap(({ accelerator }) => accelerator ?? []);
  assert.equal(new Set(accelerators).size, accelerators.length);

  // While somebody chooses how to start, only the look of the page can change.
  assert.ok(items.every(({ enabled }) => enabled !== false));
  const open = itemsOf({ ...actions, isChoosing: true })
    .filter(({ enabled, role, type }) => enabled !== false && !role && !type)
    .map(({ label }) => label);
  assert.deepEqual(open, ['Reload']);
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
    on: () => {},
    ...overrides,
  };
  return { backend, calls };
}

const feed = {
  feedUrl: UPDATE_FEED_URL,
  isPackaged: true,
  platform: 'darwin',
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
  finish();
  updater.check();
  assert.deepEqual(calls.slice(1), ['check', 'check']);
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
