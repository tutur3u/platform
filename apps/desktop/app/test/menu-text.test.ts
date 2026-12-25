import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate } from '../src/main/menu.ts';
import { MENU_TEXTS } from '../src/main/menu-text.ts';
import { stringsFor } from '../src/main/strings.ts';
import { messageText } from '../src/main/this-mac/message-text.ts';

test('every item of the menus has a Vietnamese name', () => {
  const english = new Set<string>(MENU_TEXTS.map(([, name]) => name));
  for (const restart of [null, () => {}]) {
    const menus = menuTemplate(
      stringsFor('vi'),
      messageText('vi'),
      {
        withDesk() {},
        hasLumen: true,
        fromLumen() {},
        isChoosing: false,
        restart,
        reminds: { get: () => true, set() {} },
        open() {},
        back() {},
        forward() {},
        reload() {},
      },
      true
    );
    const used = new Set<string>();
    const look = (items: MenuItemConstructorOptions[]) => {
      for (const { label, role, submenu, type } of items) {
        if (type === 'separator') continue;
        assert.ok(label, `${role} has no name`);
        assert.ok(!english.has(label), label);
        used.add(label);
        if (Array.isArray(submenu)) look(submenu);
      }
    };
    look(menus);
    for (const [role, , name] of MENU_TEXTS) assert.ok(used.has(name), role);
    // Electron and macOS still know what each of them is for.
    assert.deepEqual(
      menus.flatMap(({ role }) => role ?? []),
      ['appMenu', 'editMenu', 'windowMenu']
    );
  }
});
