import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { startTabFocus } from '../src/ui/lib/tab-focus';

const files = (pattern: string) => [...new Bun.Glob(pattern).scanSync('src/ui')].filter((path) => path !== 'focus.css').sort();
const read = (path: string) => Bun.file(`src/ui/${path}`).text();

test('no part of Lumen draws a focus ring of its own: src/ui/focus.css shows the focus everywhere', async () => {
  const found: string[] = [];
  // `focus-visible:ring-2`, `has-[…:focus-visible]:outline-2` and the like. Taking a ring away is fine.
  const words = /[\w\-[\]().:=>&*]*focus(?:-visible|-within)?\]?:-?(?:ring|outline)(?!-(?:0|none|hidden)\b)[\w\-[\]/().%]*/g;
  for (const path of files('**/*.{ts,tsx}')) for (const [word] of (await read(path)).matchAll(words)) found.push(`${path}: ${word}`);
  for (const path of files('**/*.css')) {
    const css = (await read(path)).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      if (!/:focus/.test(selector!)) continue;
      const drawn = body!.split(';').filter((line) => (/^\s*outline(-width)?\s*:/.test(line) && !/none|var\(--focus-width\)/.test(line)) || (/^\s*box-shadow\s*:/.test(line) && !/none/.test(line)));
      if (drawn.length) found.push(`${path}: ${selector!.trim()} {${drawn.join(';')} }`);
    }
  }
  expect(found).toEqual([]);
});

test('the shared focus stays inside the element, and the rings of the package are taken away', async () => {
  const css = await read('focus.css');
  expect(css).not.toContain('var(--ring)');
  expect(css).not.toContain('box-shadow');
  const offsets = [...css.matchAll(/outline-offset:\s*([^;]+);/g)].map(([, value]) => value!);
  expect(offsets.length).toBeGreaterThan(1);
  for (const value of offsets) expect(value).toMatch(/^(calc\(-1 \*|-\d|revert)/);
  // The build repeats a list in `:not` or `:is` for older browsers, and `:where` skips what a browser does not know, so a field would count as a button.
  for (const [, inside] of css.matchAll(/:not\(:where\(([\s\S]*?)\n\)\)/g)) expect(inside).not.toMatch(/:is\(|:not\([^()]*,/);
  expect(css).toContain('--tw-ring-shadow: 0 0 #0000');
  expect(css).toMatch(/forced-colors: active[\s\S]*outline: revert !important/);
});

test('a page is marked while the person moves with Tab, and no longer once they write or point', () => {
  const { document, Event } = parseHTML('<html><body><textarea></textarea></body></html>') as unknown as { document: Document; Event: typeof globalThis.Event };
  const root = document.documentElement;
  const end = startTabFocus(document);
  const press = (key: string) => document.querySelector('textarea')!.dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { key }));
  const marked = () => root.hasAttribute('data-tabbed');
  for (const stop of ['a', 'Backspace', 'Enter', 'Process']) {
    press('Tab'); expect(marked()).toBe(true);
    press('Shift'); expect(marked()).toBe(true);
    press(stop); expect([stop, marked()]).toEqual([stop, false]);
  }
  press('Tab');
  document.querySelector('textarea')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(marked()).toBe(false);
  press('Tab'); end();
  expect(marked()).toBe(false);
  press('Tab');
  expect(marked()).toBe(false);
});
