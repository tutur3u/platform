import { expect, test } from 'bun:test';
import { buildAssets } from '../src/server/assets';
import { withoutStyleElements } from '../src/server/bundled-styles';

const text = async (path: string) => new Response((await buildAssets())[path]!.body).text();

test('the rules of the toasts and the select list are in the stylesheet, not added by a script', async () => {
  const scripts = await Promise.all(Object.keys(await buildAssets()).filter((path) => path.endsWith('.js')).map(text));
  const css = await text('/assets/app.css');
  expect(css).toContain('[data-sonner-toaster]');
  expect(css).toMatch(/\[data-radix-select-viewport\][^{]*\{[^}]*scrollbar-width:\s*none/);
  for (const rule of ['[data-sonner-toaster][dir=ltr]', '[data-radix-select-viewport]{']) {
    expect(scripts.filter((script) => script.includes(rule))).toEqual([]);
  }
});

test('a library that adds its styles in a new way fails the build', () => {
  expect(() => withoutStyleElements('/node_modules/sonner/dist/index.mjs', 'export {}')).toThrow('bundled-styles.ts');
  expect(withoutStyleElements('/node_modules/sonner/dist/index.mjs', 'a\n__insertCSS("b");\nc')).toBe('a\n\nc');
});
