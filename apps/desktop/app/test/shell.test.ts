import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  BUNDLE_ID,
  PRODUCT_NAME,
  PROTOCOL_SCHEME,
  QUICK_LINKS,
} from '../src/main/config.ts';
import { menuTemplate } from '../src/main/menu.ts';
import {
  offlinePageUrl,
  retryTarget,
  shouldShowOfflinePage,
} from '../src/main/offline.ts';
import { stringsFor } from '../src/main/strings.ts';
import { createUpdater, type UpdateBackend } from '../src/main/updater.ts';
import { isFirstPartyUrl } from '../src/main/url-policy.ts';

const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test('the package and the bundle carry the same identity as the code', () => {
  assert.equal(PRODUCT_NAME, 'Tuturuuu Desktop Nightly');
  assert.equal(BUNDLE_ID, 'com.tuturuuu.desktop');
  const builder = readJson('../packaging/electron-builder.json');
  assert.equal(builder.appId, BUNDLE_ID);
  assert.equal(builder.productName, PRODUCT_NAME);
  assert.deepEqual(builder.protocols[0].schemes, [PROTOCOL_SCHEME]);
  assert.equal(readJson('../package.json').productName, PRODUCT_NAME);
});

test('the Go menu opens each quick link and history action', () => {
  const calls: string[] = [];
  const template = menuTemplate(stringsFor('en'), {
    open: (url) => calls.push(url),
    back: () => calls.push('back'),
    forward: () => calls.push('forward'),
    reload: () => calls.push('reload'),
  });
  const items = template.flatMap(({ submenu }) =>
    Array.isArray(submenu) ? submenu : []
  );
  for (const item of items)
    if (item.click) (item.click as unknown as () => void)();
  assert.deepEqual(calls, [
    'reload',
    'back',
    'forward',
    'https://tuturuuu.com/',
    'https://finance.tuturuuu.com/',
    'https://forms.tuturuuu.com/',
    'https://meet.tuturuuu.com/',
    'https://tuturuuu.com/tasks',
  ]);
  const accelerators = items.flatMap(({ accelerator }) => accelerator ?? []);
  assert.equal(new Set(accelerators).size, accelerators.length);
  assert.ok(QUICK_LINKS.every(({ url }) => isFirstPartyUrl(url)));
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
    setFeedURL: ({ url }) => void calls.push(`feed ${url}`),
    checkForUpdates: () => void calls.push('check'),
    on: () => {},
    ...overrides,
  };
  return { backend, calls };
}

const feed = {
  feedUrl: 'https://updates.example/mac',
  isPackaged: true,
  platform: 'darwin',
  log: () => {},
};

for (const [status, options] of [
  ['no-feed', { feedUrl: null }],
  ['development', { isPackaged: false }],
  ['unsupported-platform', { platform: 'linux' }],
  ['invalid-feed', { feedUrl: 'http://updates.example/mac' }],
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
  assert.deepEqual(calls, ['feed https://updates.example/mac', 'check']);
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
