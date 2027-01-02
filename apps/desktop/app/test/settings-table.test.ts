import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { SettingsKept } from '../src/main/settings/kept.ts';
import { settingsTable } from '../src/main/settings/table.ts';
import type { UpdateControl } from '../src/main/updates/control.ts';
import { lockSpan, TIMES } from '../src/shared/lock.ts';
import { CHANGES } from '../src/shared/news/changes.ts';
import { type AppFacts, LUMEN_PAGES } from '../src/shared/settings.ts';

const page = { project: null, isCurrent: () => true };
const clicked = { wasClicked: () => true, page };
const notClicked = { wasClicked: () => false, page };
const fine = { ok: true, value: null };
const failed = { ok: false, why: 'failed' };
const notAllowed = { ok: false, why: 'not-allowed' };

function theTable(
  isOpen = () => true,
  kept = new SettingsKept('/nowhere/settings-kept.json')
) {
  const done: unknown[] = [];
  const updates = {
    check: () => done.push('check') > 0,
    auto: (on: unknown) => done.push({ on }) > 0 && typeof on === 'boolean',
    when: (when: unknown) => done.push({ when }) > 0 && when === 'ask',
    retry: () => done.push('retry') > 0,
    accept: (version: unknown) =>
      done.push({ version }) > 0 && version === '1.0.2',
    install: async () => done.push('install') > 0,
    async open(to: unknown) {
      done.push({ to });
      if (to !== 'stable') throw new Error('not here');
      return false;
    },
  } as unknown as UpdateControl;
  const table = settingsTable({
    facts: () => ({ version: '1.0.1' }) as AppFacts,
    close: () => void done.push('close'),
    go: (way) => void done.push(way),
    fold: (isFolded) => void done.push(isFolded),
    offline: (on) => void done.push({ offline: on }),
    kept,
    updates: () => updates,
    needsConnection: () => false,
    exportCopy: () => void done.push('export'),
  });
  return { calls: createOwnCalls([table], isOpen), done };
}
const later = () => new Promise((resolve) => setImmediate(resolve));

test('a click in Settings leads to a named place and nowhere else', async () => {
  const { calls, done } = theTable();
  const ways = [
    { to: 'apps' },
    { to: 'app', app: 'notes' },
    { to: 'app', app: 'chat' },
    { to: 'sign-in' },
  ];
  for (const way of ways) {
    assert.deepEqual(await calls('settings.go', way, notClicked), failed);
    assert.deepEqual(await calls('settings.go', way, clicked), fine);
    await later();
  }
  assert.deepEqual(done, ways);
  for (const way of [
    { to: 'app', app: 'lumen' },
    ...LUMEN_PAGES.map((page) => ({ to: 'lumen', page })),
    ...[null, undefined, 'apps', [], {}, { to: 'lumen' }, { to: 'app' }],
    ...[
      { to: 'apps', page: 'about' },
      { to: 'app', app: 'nothing' },
    ],
    ...[
      { to: 'app', app: '/notes' },
      { to: 'app', app: 'toString' },
    ],
    ...[{ to: 'app', app: 'notes', page: 'about' }, { to: 'mac' }],
    ...[
      { to: 'lumen', page: 'usage' },
      { to: 'lumen', page: "about'" },
    ],
    ...[{ to: 'https://tuturuuu.com' }, { page: 'about' }],
  ]) {
    assert.deepEqual(await calls('settings.go', way, notClicked), failed);
    assert.deepEqual(
      await calls('settings.go', way, clicked),
      notAllowed,
      JSON.stringify(way)
    );
  }
  await later();
  assert.deepEqual(done, ways);
});

test('a lock or a replaced page cancels a queued native destination', async () => {
  for (const reason of ['lock', 'page']) {
    let open = true;
    let current = true;
    const { calls, done } = theTable(() => open);
    const request = {
      ...clicked,
      page: { project: null, isCurrent: () => current },
    };
    const way = { to: 'app', app: 'chat' };
    assert.deepEqual(await calls('settings.go', way, request), fine);
    if (reason === 'lock') open = false;
    else current = false;
    await later();
    assert.deepEqual(done, []);
  }
});

test('it closes and reads without a click, and looks for updates with one', async () => {
  const { calls, done } = theTable();
  const facts = await calls('settings.facts', null, notClicked);
  assert.deepEqual(facts, {
    ok: true,
    value: { version: '1.0.1', kept: {} },
  });
  assert.deepEqual(await calls('settings.check', null, notClicked), failed);
  assert.deepEqual(done, []);
  assert.deepEqual(await calls('settings.check', null, clicked), fine);
  assert.deepEqual(await calls('settings.close', null, notClicked), fine);
  // The page gets its answer before it ends.
  assert.deepEqual(done, ['check']);
  await later();
  assert.deepEqual(done, ['check', 'close']);
});

test('updates change only after a click, with exactly one known value', async () => {
  const { calls, done } = theTable();
  const asked: [string, unknown, unknown, unknown?][] = [
    ['settings.updateAuto', { on: false }, { on: false }],
    ['settings.updateWhen', { when: 'ask' }, { when: 'ask' }],
    ['settings.install', {}, 'install'],
    ['settings.retry', {}, 'retry'],
    ['settings.accept', { version: '1.0.2' }, { version: '1.0.2' }],
    ['settings.export', {}, 'export'],
    // The person said no to the box of the app, which is no fault.
    ['settings.channel', { to: 'stable' }, { to: 'stable' }],
  ];
  for (const [name, value, reached] of asked) {
    assert.deepEqual(await calls(name, value, notClicked), failed, name);
    assert.deepEqual(done, []);
    assert.deepEqual(await calls(name, value, clicked), fine, name);
    assert.deepEqual(done.splice(0), [reached]);
  }
  for (const [name, value] of [
    ['settings.updateAuto', { on: 'yes' }],
    ['settings.updateAuto', { on: true, when: 'idle' }],
    ['settings.updateWhen', null],
    ['settings.accept', {}],
    ['settings.accept', { version: '1.0.3' }],
    ['settings.channel', { to: 'dev' }],
    ['settings.channel', { to: 'stable', url: 'https://example.com' }],
  ] as const)
    assert.deepEqual(await calls(name, value, clicked), failed);
});

test('the sidebar folds only by a click, and only to one of two ways', async () => {
  const { calls, done } = theTable();
  assert.deepEqual(
    await calls('settings.fold', { isFolded: true }, notClicked),
    failed
  );
  for (const wrong of [null, undefined, true, {}, { isFolded: 1 }])
    assert.deepEqual(await calls('settings.fold', wrong, clicked), notAllowed);
  assert.deepEqual(done, []);
  assert.deepEqual(
    await calls('settings.fold', { isFolded: true }, clicked),
    fine
  );
  assert.deepEqual(
    await calls('settings.fold', { isFolded: false }, clicked),
    fine
  );
  assert.deepEqual(done, [true, false]);
});

test('Offline mode turns only by a click, and only on or off', async () => {
  const { calls, done } = theTable();
  assert.deepEqual(
    await calls('settings.offline', { on: true }, notClicked),
    failed
  );
  for (const wrong of [
    ...[null, undefined, true, 'on', [], [true], {}],
    ...[{ on: 1 }, { on: 'true' }, { on: null }, { isOn: true }],
    { on: true, app: 'mail' },
  ])
    assert.deepEqual(
      await calls('settings.offline', wrong, clicked),
      notAllowed,
      JSON.stringify(wrong)
    );
  assert.deepEqual(done, []);
  for (const on of [true, false])
    assert.deepEqual(await calls('settings.offline', { on }, clicked), fine);
  assert.deepEqual(done, [{ offline: true }, { offline: false }]);
});

test('what was closed stays closed after a restart, and only known names are kept', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'settings-kept-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'settings-kept.json');
  const start = () => theTable(undefined, new SettingsKept(path)).calls;
  const kept = async (calls: ReturnType<typeof start>) =>
    (
      (await calls('settings.facts', null, notClicked)) as {
        value: AppFacts;
      }
    ).value.kept;
  const given = { name: 'notice.trying', on: true };
  const first = start();
  assert.deepEqual(await kept(first), {});
  for (const wrong of [
    ...[null, undefined, 'notice.trying', [], {}],
    ...[{ name: 'notice.trying' }, { ...given, on: 1 }],
    ...[
      { ...given, name: 'toString' },
      { ...given, path: '/' },
    ],
  ])
    assert.deepEqual(
      await first('settings.keep', wrong, clicked),
      notAllowed,
      JSON.stringify(wrong)
    );
  assert.deepEqual(await kept(first), {});
  // VoiceOver presses without a click of the mouse.
  assert.deepEqual(await first('settings.keep', given, notClicked), fine);
  assert.deepEqual(await kept(first), { 'notice.trying': true });
  assert.deepEqual(await kept(start()), { 'notice.trying': true });
  for (const [text, is] of [
    ['{', {}],
    ['null', {}],
    ['{"notice.trying":"yes"}', {}],
    ['{"notice.trying":true,"other":true}', { 'notice.trying': true }],
  ] as const) {
    writeFileSync(path, text);
    assert.deepEqual(await kept(start()), is, text);
  }
});

test('every change that leads somewhere leads to a place that Settings knows', () => {
  for (const { id, open } of CHANGES)
    assert.ok(
      !open ||
        open === 'app' ||
        open === '/apps' ||
        open.startsWith('/settings/'),
      id
    );
});

test('the page of the lock says it in the words of the menu', async () => {
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier === 'electron'
        ? {
            url: 'data:text/javascript,export const app = {}',
            format: 'module',
            shortCircuit: true,
          }
        : next(specifier, context),
  });
  const { lockText } = await import('../src/main/lock/text.ts');
  const words = await import('../pages/src/ui/app/texts/frame.ts');
  for (const language of ['en', 'vi'] as const) {
    const menu = lockText(language);
    const here: Record<string, string> = words[language];
    assert.equal(here['lock.title'], menu.lock);
    assert.equal(here['lock.on'], menu.on);
    // An English menu writes "Lock Now", and a page writes "Lock now".
    const plain = (words = '') =>
      language === 'en' ? words.toLowerCase() : words;
    assert.equal(plain(here['lock.now']), plain(menu.now));
    assert.equal(plain(here['lock.after0']), plain(menu.time(0)));
    for (const time of [...TIMES.slice(1), 95])
      assert.equal(
        plain(
          here['lock.afterTime']?.replace('{time}', lockSpan(time, language))
        ),
        plain(menu.time(time)),
        `${time}`
      );
  }
});

test('the refused legacy pages cover every Lumen settings tab', () => {
  const path = '../pages/src/ui/settings-navigation.ts';
  const text = readFileSync(new URL(path, import.meta.url), 'utf8');
  const groups = [...text.matchAll(/^ {2}\{ id: '\w+', tabs: \[(.*)\] \},$/gm)];
  const tabs = groups.flatMap(([, names = '']) =>
    [...names.matchAll(/'(\w+)'/g)].map(([, name]) => name)
  );
  assert.deepEqual(tabs, [...LUMEN_PAGES]);
});
