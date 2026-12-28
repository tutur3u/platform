import { expect, test } from 'bun:test';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseHTML } from 'linkedom';
import { type ComponentType, createElement, type ReactNode } from 'react';

/**
 * Each of these keeps a list of what is open: which part holds the keyboard,
 * and which one Escape closes. With two copies a dialog doesn't know about a
 * menu in it. It takes the keyboard back, and Escape closes the dialog too.
 */
const RADIX = '@radix-ui/react-';
const PARTS = [`${RADIX}focus-scope`, `${RADIX}dismissable-layer`] as const;
const USERS = [
  'dialog',
  'dropdown-menu',
  'menu',
  'popover',
  'select',
  'tooltip',
].map((name) => `${RADIX}${name}`);

/** Where a package is that this folder asks for. */
const folderOf = (name: string, from: string): string => {
  for (let at = from; ; at = dirname(at)) {
    const place = join(at, 'node_modules', name);
    if (existsSync(place)) return realpathSync(place);
    if (at === dirname(at)) throw new Error(`${name} is not installed`);
  }
};

test('every dialog, menu, list and popover shares one list of what is open', () => {
  const copies = new Map<string, Set<string>>(
    PARTS.map((name) => [name, new Set()])
  );
  const seen = new Set<string>();
  const users = new Set<string>();
  const follow = (folder: string) => {
    if (seen.has(folder)) return;
    seen.add(folder);
    const { name, dependencies = {} } = JSON.parse(
      readFileSync(join(folder, 'package.json'), 'utf8')
    ) as { name: string; dependencies?: Record<string, string> };
    users.add(name);
    for (const next of Object.keys(dependencies)) {
      if (!/^(?:@radix-ui\/|(?:cmdk|vaul|radix-ui)$)/.test(next)) continue;
      const place = folderOf(next, folder);
      copies.get(next)?.add(place);
      follow(place);
    }
  };
  // The parts that the pages draw with. Excalidraw has older ones of its own.
  follow(folderOf('@tuturuuu/ui', join(import.meta.dir, '..')));

  expect([...users]).toEqual(expect.arrayContaining(USERS));
  for (const [name, places] of copies)
    expect([name, places.size]).toEqual([name, 1]);
});

/** The part that hears Escape, as this package gets it. */
const layerOf = async (name: string) => {
  const ui = folderOf('@tuturuuu/ui', join(import.meta.dir, '..'));
  // A dropdown menu gets it through the package for every kind of menu.
  const from =
    name === 'menu'
      ? folderOf('@radix-ui/react-menu', folderOf(`${RADIX}dropdown-menu`, ui))
      : folderOf(`${RADIX}${name}`, ui);
  const { DismissableLayer } = await import(Bun.resolveSync(PARTS[1], from));
  return DismissableLayer as ComponentType<{
    onDismiss: () => void;
    children?: ReactNode;
  }>;
};

test('Escape closes only what lies on a dialog, and the dialog keeps its typed text', async () => {
  const { window, document } = parseHTML(
    '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
  );
  const before = new Map<string, PropertyDescriptor | undefined>();
  const page = { window, document, CustomEvent: window.CustomEvent };
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
  const escape = async () => {
    const event = new window.Event('keydown', {
      bubbles: true,
      cancelable: true,
    });
    Object.assign(event, { key: 'Escape' });
    document.dispatchEvent(event);
    await settle();
  };
  try {
    const { createRoot } = await import('react-dom/client');
    const Dialog = await layerOf('dialog');
    for (const name of ['menu', 'select', 'popover', 'tooltip']) {
      const Inner = await layerOf(name);
      const open = { dialog: true, inner: false };
      const root = createRoot(document.getElementById('root') as never);
      const draw = async () => {
        root.render(
          open.dialog
            ? createElement(
                Dialog,
                { onDismiss: () => void close('dialog') },
                createElement('textarea', { key: 'text' }),
                open.inner &&
                  createElement(Inner, {
                    key: 'inner',
                    onDismiss: () => void close('inner'),
                  })
              )
            : null
        );
        await settle();
      };
      const close = (one: 'dialog' | 'inner') => {
        open[one] = false;
        return draw();
      };
      await draw();
      const field = document.querySelector('textarea');
      if (!field) throw new Error('The dialog has no field');
      field.value = 'typed';
      // As a person does it: the dialog is there before the menu in it.
      open.inner = true;
      await draw();

      await escape();
      expect([name, open]).toEqual([name, { dialog: true, inner: false }]);
      expect(document.querySelector('textarea')).toBe(field);
      expect(field.value).toBe('typed');
      // The dialog hears Escape too, once nothing lies on it.
      await escape();
      expect([name, open.dialog]).toEqual([name, false]);
      root.unmount();
      await settle();
    }
  } finally {
    for (const [name, own] of before)
      if (own) Object.defineProperty(globalThis, name, own);
      else Reflect.deleteProperty(globalThis, name);
  }
});
