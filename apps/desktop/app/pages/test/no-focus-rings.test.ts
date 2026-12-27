import { expect, test } from 'bun:test';
import { Glob } from 'bun';

const app = new URL('../../', import.meta.url).pathname;
const read = (path: string) => Bun.file(app + path).text();
const filesOf = async (pattern: string) =>
  Array.fromAsync(new Glob(pattern).scan({ cwd: app }));

/** What a style says about outlines, without what only the system asks for. */
const outlines = (css: string) =>
  [
    ...css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(
        /@media \((?:forced-colors|prefers-contrast)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g,
        ''
      )
      .matchAll(/(?<![\w-])outline\s*:\s*([^;}]+)/g),
  ].map(([, value = '']) => value.trim());

test('no style of the app draws a ring around what has the focus', async () => {
  const files = [
    ...(await filesOf('pages/src/ui/**/*.css')),
    ...(await filesOf('assets/this-mac/*.css')),
  ];
  expect(files.length).toBeGreaterThan(20);
  for (const file of files)
    for (const value of outlines(await read(file)))
      expect(`${file}: ${value}`).toMatch(
        /: (none|var\(--focus-width\) solid var\(--(focus-line|ring)\))$/
      );
  // The width is there only for more contrast.
  for (const file of [
    'pages/src/ui/focus.css',
    'assets/this-mac/this-mac.css',
  ]) {
    const css = await read(file);
    expect(css).toMatch(/--focus-width: 0px;/);
    expect(css).toMatch(
      /@media \(prefers-contrast: more\)[^}]*--focus-width: 2px;/
    );
  }
});

test('no part puts a ring around a control inside it', async () => {
  // `focus.css` takes away a ring on the control itself, but not on its frame.
  const own =
    /(?:has-focus-visible|has-\[:focus-visible\]|focus-within|group-focus-visible):(?:outline|ring)-(?!0)/;
  for (const file of await filesOf('pages/src/ui/**/*.tsx'))
    expect(own.test(await read(file)) ? file : '').toBe('');
});

test('a small round or square box shows its place on the row around it', async () => {
  // The system draws the box itself, so it can't take a tint of its own.
  for (const file of await filesOf('pages/src/ui/**/*.tsx')) {
    const page = await read(file);
    if (/type=(?:"(?:radio|checkbox)"|\{[^}]*'(?:radio|checkbox)')/.test(page))
      expect(page.includes('data-focus-frame=""') ? '' : file).toBe('');
  }
});
