import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import { barPageUrl, drawnBeside } from '../src/main/app-bar.ts';
import { LOCK_KEYS } from '../src/main/lock/lock-menu.ts';
import { type MenuActions, menuTemplate } from '../src/main/menu.ts';
import { stringsFor } from '../src/main/strings.ts';
import { messageText } from '../src/main/this-mac/message-text.ts';
import { readPins, savedPins } from '../src/shared/apps/pins.ts';
import { MENU_KEYS } from '../src/shared/menu-keys.ts';

function menu(
  locale: 'en' | 'vi',
  isMac: boolean,
  extra: Partial<MenuActions>
) {
  const calls: string[] = [];
  const text = stringsFor(locale);
  const actions: MenuActions = {
    hasLumen: false,
    hasPages: true,
    isChoosing: false,
    open: (app) => calls.push(app),
    // A handler can still exist when the window has no Lumen interface.
    openInLumen(part, byKeys) {
      calls.push(`lumen:${part}:${byKeys}`);
      return true;
    },
    withDesk: () => assert.fail(),
    reminds: { get: () => false, set: () => assert.fail() },
    search: (byKeys) => calls.push(`search:${byKeys}`),
    back: () => calls.push('back'),
    forward: () => calls.push('forward'),
    reload: () => calls.push('reload'),
    lock: [{ accelerator: LOCK_KEYS, click: () => calls.push('lock') }],
    ...extra,
  };
  const items = menuTemplate(text, messageText(locale), actions, isMac).flatMap(
    ({ submenu }) => (Array.isArray(submenu) ? submenu : [])
  );
  const press = (key: string) => {
    const matches = items.filter((item) => item.accelerator === key);
    assert.equal(matches.length, 1, key);
    const [item] = matches;
    assert.ok(item?.click);
    assert.notEqual(item.enabled, false);
    click(item, true);
  };
  return { text, items, calls, press };
}

function click(
  item: MenuItemConstructorOptions,
  triggeredByAccelerator = false
) {
  assert.ok(item.click);
  Reflect.apply(item.click, undefined, [
    item,
    null,
    { triggeredByAccelerator },
  ]);
}

const GRAPH = 'CmdOrCtrl+Shift+G';
const CHAT = 'CmdOrCtrl+4';

for (const locale of ['en', 'vi'] as const) {
  test(`${locale}: a hidden pin leaves room for Chat in both lists`, () => {
    const pins = readPins({
      since: 3,
      in: ['lumen', 'chat', 'notes'],
      out: ['lumen', 'chat', 'tasks'],
    });
    const before = savedPins(pins);
    const text = stringsFor(locale);
    const hidden = decodeURIComponent(
      barPageUrl(text, locale, false, true, pins, 1, true)
    );
    assert.doesNotMatch(hidden, /data-app="lumen"/);
    assert.match(hidden, /data-app="settings"/);
    assert.match(hidden, /data-app="user"/);
    assert.match(hidden, /data-profile /);
    assert.match(hidden, /aria-keyshortcuts="Meta\+K"/);
    assert.equal(savedPins(pins), before);
    const restored = readPins(JSON.parse(before));
    const visible = decodeURIComponent(
      barPageUrl(text, locale, true, true, restored, 'all')
    );
    for (const side of ['in', 'out'] as const) {
      const buttons = (page: string) =>
        [...page.matchAll(/data-app="([^"]+)" class="(in|out)"/g)]
          .filter((match) => match[2] === side)
          .map((match) => match[1]);
      assert.deepEqual(buttons(hidden), ['chat']);
      assert.deepEqual(buttons(visible), pins[side]);
    }
    const defaults = decodeURIComponent(barPageUrl(text, locale, false, true));
    assert.doesNotMatch(defaults, /data-app="lumen"/);
    assert.match(defaults, /data-app="chat"/);
  });

  for (const isMac of [true, false]) {
    const where = `${locale} ${isMac ? 'app' : 'file'} menu`;
    test(`${where}: native Settings keeps its shortcut`, () => {
      for (const extra of [{}, { openInLumen: null }]) {
        const { calls, items, press, text } = menu(locale, isMac, extra);
        const hidden = [text.lumen, text.lumenGraph, text.lumenSettings];
        assert.ok(items.every(({ label }) => !hidden.includes(label ?? '')));
        assert.ok(items.every((item) => item.accelerator !== GRAPH));
        const settings = items.find(
          (item) => item.label === `${text.settings}…`
        );
        assert.ok(settings);
        click(settings);
        press(MENU_KEYS.settings);
        press(CHAT);
        press(MENU_KEYS.search);
        assert.deepEqual(calls, [
          'settings',
          'settings',
          'chat',
          'search:true',
        ]);
        if (isMac) {
          press(LOCK_KEYS);
          assert.equal(calls.at(-1), 'lock');
        }
      }
    });

    test(`${where}: no Settings key without either UI`, () => {
      const { items } = menu(locale, isMac, { hasPages: false });
      assert.ok(items.every((item) => item.accelerator !== MENU_KEYS.settings));
      assert.ok(items.every((item) => item.accelerator !== GRAPH));
    });

    test(`${where}: a window with Lumen UI keeps its entries and keys`, () => {
      const { calls, items, press, text } = menu(locale, isMac, {
        hasLumen: true,
      });
      const lumen = items.find((item) => item.label === text.lumen);
      assert.ok(lumen);
      click(lumen);
      press(GRAPH);
      press(MENU_KEYS.settings);
      assert.deepEqual(calls, [
        'lumen',
        'lumen:graph:true',
        'lumen:settings:true',
      ]);
    });
  }
}

test('choosing how to start keeps Chat, search and Settings disabled', () => {
  const { items } = menu('en', true, { isChoosing: true });
  for (const key of [CHAT, MENU_KEYS.search, MENU_KEYS.settings]) {
    const item = items.find(({ accelerator }) => accelerator === key);
    assert.equal(item?.enabled, false, key);
  }
});

test('a window without Lumen UI offers no lab link to the website', () => {
  const url = 'https://tuturuuu.com/tasks/team';
  assert.equal(
    drawnBeside(url, false, () => true),
    'apps library'
  );
  assert.equal(
    drawnBeside(url, true, () => true),
    'apps library lab'
  );
  assert.equal(drawnBeside('https://tuturuuu.com/login', false), '');
});
