import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { PRODUCT_NAME } from '../src/main/config.ts';
import { setLocked, whileOpen } from '../src/main/lock/state.ts';
import { SOURCE } from '../src/shared/build.ts';
import { CHANNEL } from '../src/shared/news/entries.ts';
import type { AppFacts } from '../src/shared/settings.ts';
import { app, Menu, seen } from './fake-electron.ts';
import { BUILD, startWithPages } from './news-help.ts';

test('macOS About reopens the app at Settings with the current build only', async (t) => {
  let menu: Electron.MenuItemConstructorOptions[] = [];
  const make = Menu.buildFromTemplate;
  t.mock.method(Menu, 'buildFromTemplate', (items: typeof menu) => {
    menu = items;
    return make(items);
  });
  const source = { ...SOURCE };
  const built = { ...BUILD };
  t.after(() => {
    Object.assign(SOURCE, source);
    Object.assign(BUILD, built);
    setLocked(false);
  });
  const release = BUILD.version;
  t.mock.method(app, 'getVersion', () => release);
  const seenAt = BUILD.at;
  const { overHome, noted } = await startWithPages(t, (folder) => {
    writeFileSync(join(folder, 'started'), '');
    writeFileSync(join(folder, 'news.json'), JSON.stringify({ build: seenAt }));
  });
  for (const window of seen.windows) window.destroy();
  await sleep(20);
  const first = () => {
    const submenu = menu[0]?.submenu;
    assert.ok(Array.isArray(submenu));
    return submenu[0];
  };
  const about = first();
  assert.ok(about?.enabled && about.click);
  assert.equal(about.label, `About ${PRODUCT_NAME}`);
  assert.equal(about.role, undefined);
  // Automatic news on reopen must not replace About or count as read.
  BUILD.at = '2026-12-27T06:00:00Z';
  (about.click as () => void)();
  await sleep(100);
  assert.deepEqual(overHome(), ['/settings/about']);
  assert.equal(noted(), seenAt);
  const page = seen.contents.findLast(
    (item) => !item.destroyed && item.url.endsWith('#/settings/about')
  );
  assert.ok(page);
  const window = seen.windows.find((one) => !one.destroyed);
  assert.ok(window);
  const ask = async () =>
    (await page.ipc.handlers.get('pages:own')?.(
      { senderFrame: page.mainFrame },
      'settings.facts',
      {}
    )) as { ok: boolean; value: AppFacts };
  const read = async () => {
    const answer = await ask();
    assert.equal(answer.ok, true);
    return answer.value;
  };
  setLocked(true);
  const locked = first();
  assert.equal(locked?.label, about.label);
  assert.equal(locked?.enabled, false);
  assert.equal(locked?.click, undefined);
  assert.equal(locked?.role, undefined);
  assert.equal(window.stage.shown, false);
  assert.equal((await ask()).ok, false);
  // An old click cannot change pages under the curtain or over a question.
  (about.click as () => void)();
  assert.equal(page.last.has('pages:go'), false);
  setLocked(false);
  assert.equal(window.stage.shown, true);
  const resumed = first();
  assert.ok(resumed?.enabled && resumed.click);
  const open = resumed.click as () => void;
  await whileOpen(async () => open(), undefined);
  assert.equal(page.last.has('pages:go'), false);
  open();
  assert.deepEqual(page.last.get('pages:go'), ['/settings/about']);
  assert.deepEqual(overHome(), ['/settings/about']);

  Object.assign(process, { getSystemVersion: () => '26.0' });
  const versions = process.versions;
  Object.defineProperty(process, 'versions', {
    configurable: true,
    value: {
      ...versions,
      electron: '42.1.2',
      chrome: '148.0.1.2',
      v8: '15.6.75.113-electron.c7ba4130c1049e77',
      privatePath: '/Users/example',
    },
  });
  t.after(() => {
    Object.defineProperty(process, 'versions', { value: versions });
    Reflect.deleteProperty(process, 'getSystemVersion');
  });
  const commit = '1a'.repeat(20);
  Object.assign(SOURCE, { commit, engine: '0.7.1' });
  const facts = await read();
  assert.equal(facts.version, BUILD.version);
  assert.equal(facts.channel, CHANNEL);
  assert.equal(facts.build, BUILD.number);
  assert.equal(facts.time, BUILD.at);
  assert.equal(facts.commit, commit);
  assert.equal(facts.system, `macOS 26.0 (${process.arch})`);
  assert.deepEqual(facts.runtime, {
    electron: '42.1.2',
    chrome: '148.0.1.2',
    chromium: null,
    node: versions.node,
    v8: '15.6.75.113-electron.c7ba4130c1049e77',
  });
  const { NO_UPDATES } = await import('../src/main/updates/start.ts');
  const { appFacts } = await import('../src/main/settings/facts.ts');
  const native = { lumen: false, engine: true };
  const chat = appFacts(NO_UPDATES, native, ['chat'], null, true);
  assert.equal(chat.hasLumen, false);
  assert.equal(chat.hasEngine, true);
  assert.ok(!Object.hasOwn(chat, 'engine'));
  const absent = { lumen: true, engine: false };
  const without = appFacts(NO_UPDATES, absent, [], null, false);
  assert.ok(!Object.hasOwn(without, 'engine'));
  Object.assign(process.versions, { v8: '15.6.75.113-electron.private' });
  assert.equal(appFacts(NO_UPDATES, native, [], null, false).runtime.v8, null);
  BUILD.version = '0.0.1';
  const stale = await read();
  assert.equal(stale.build, null);
  assert.equal(stale.time, null);
});
