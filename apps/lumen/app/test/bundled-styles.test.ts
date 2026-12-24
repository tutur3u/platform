import { expect, test } from 'bun:test';
import { join } from 'node:path';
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

test('every variable set for the whole page reaches the built stylesheet', async () => {
  const names = (rule: string) => [...rule.matchAll(/--[\w-]+(?=\s*:)/g)].map(([name]) => name);
  const folder = join(import.meta.dir, '../src/ui');
  const built = new Set([...(await text('/assets/app.css')).matchAll(/([^{};]*)\{([^{}]*)\}/g)]
    .flatMap(([, selectors, rule]) => selectors!.split(',').some((one) => [':root', 'html'].includes(one.trim())) ? names(rule!) : []));
  const lost: string[] = [];
  let found = 0;
  for await (const file of new Bun.Glob('**/*.css').scan(folder)) {
    const css = (await Bun.file(join(folder, file)).text()).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, rule] of css.matchAll(/(?:^|[}\n])\s*(?::root|html)\s*\{([^{}]*)\}/g)) for (const name of names(rule!)) {
      found += 1;
      if (!built.has(name)) lost.push(`${file} ${name}`);
    }
  }
  expect(found).toBeGreaterThan(20);
  expect(lost).toEqual([]);
});

test('a library that adds its styles in a new way fails the build', () => {
  expect(() => withoutStyleElements('/node_modules/sonner/dist/index.mjs', 'export {}')).toThrow('bundled-styles.ts');
  expect(withoutStyleElements('/node_modules/sonner/dist/index.mjs', 'a\n__insertCSS("b");\nc')).toBe('a\n\nc');
});

test('the files of the page stand in the order of their addresses, so two builds of one source are the same bytes', async () => {
  const paths = Object.keys(await buildAssets());
  expect(paths.length).toBeGreaterThan(100);
  expect(paths).toEqual([...paths].sort());
});
