import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { allowed, inBun, notices, noticesOf, packageOf } from '../release/notices';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

/** A folder with invented packages: each file by its path. */
function project(files: Record<string, string | object>) {
  const root = mkdtempSync(join(tmpdir(), 'lumen-notices-'));
  folders.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
}
const pack = (name: string, more: object = { license: 'MIT' }) => ({ name, version: '1.0.0', ...more });

test('only licences on the list pass, and one side of a choice is enough', () => {
  for (const fine of ['MIT', 'Apache-2.0', 'OFL-1.1', '(MPL-2.0 OR Apache-2.0)', '(MIT AND Zlib)', 'MIT AND ISC AND BSD-3-Clause']) expect([fine, allowed(fine)]).toEqual([fine, true]);
  for (const not of ['GPL-3.0-or-later', 'LGPL-2.1', 'MIT AND GPL-2.0', 'UNLICENSED', 'SEE LICENSE IN LICENSE.md', '', '(MIT AND (GPL-2.0 OR LGPL-2.1))']) expect([not, allowed(not)]).toEqual([not, false]);
});

describe('a package', () => {
  const of = (info: object, files: Record<string, string> = { LICENSE: 'Permission' }) => {
    const root = project({ 'node_modules/thing/package.json': info, ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`node_modules/thing/${path}`, text])) });
    return () => noticesOf(join(root, 'node_modules/thing'));
  };

  test('without a licence, with one that is not on the list or without its text stops the build', () => {
    expect(of(pack('thing', {}))).toThrow('thing 1.0.0 states no licence');
    expect(of(pack('thing', { license: 'GPL-3.0' }))).toThrow('has the licence GPL-3.0');
    expect(of(pack('thing'), {})).toThrow('comes without the text of its licence');
    // A licence of something inside it is not its own.
    expect(of(pack('thing'), { 'dist/inner/LICENSE': 'Inner' })).toThrow('comes without the text of its licence');
    expect(of(pack('thing'), { 'license.js': 'export default 1' })).toThrow('comes without the text of its licence');
  });

  test('brings every text it has, also those of what it contains, but not the licence that is not taken', () => {
    const found = of(pack('thing', { license: '(MPL-2.0 OR Apache-2.0)' }), { LICENSE: 'Apache', 'LICENSE-MPL': 'Mozilla', NOTICE: 'Notice', 'dist/inner/LICENSE_FONT': 'Font', 'node_modules/other/LICENSE': 'Other' })();
    expect(found.map(({ name, text }) => [name, text])).toEqual([['thing 1.0.0', 'Apache'], ['thing 1.0.0', 'Notice'], ['thing 1.0.0 (dist/inner/LICENSE_FONT)', 'Font']]);
    // The package's own licence is not claimed for what it contains.
    expect(found.map(({ licence }) => licence)).toEqual(['(MPL-2.0 OR Apache-2.0)', '(MPL-2.0 OR Apache-2.0)', 'as stated below']);
  });

  test('brings the licences of code it copied and does not name, and the full text where its own file only points to one', () => {
    for (const [name, words] of Object.entries({ cytoscape: ['Gaëtan Renaudeau', 'Ralf S. Engelschall'], 'd3-array': ['Vladimir Agafonkin', 'Python Software Foundation'], 'fast-json-patch': ['Evgeny Poberezkin'], pako: ['Jean-loup Gailly and Mark Adler'], '@cfworker/json-schema': ['Mathias Bynens', 'Evgeny Poberezkin'] })) {
      const text = of(pack(name))().map((notice) => notice.text).join('\n');
      for (const word of ['Permission', ...words]) expect([name, text.includes(word)]).toEqual([name, true]);
    }
    expect(of(pack('@workflow/serde', { license: 'Apache-2.0' }), { 'LICENSE.md': 'See the LICENSE file' })()[0]!.text).toContain('Grant of Patent License');
  });

  test('may state its licence in the older forms', () => {
    expect(of(pack('thing', { license: { type: 'ISC' } }))()[0]!.licence).toBe('ISC');
    expect(of(pack('thing', { licenses: [{ type: 'MIT' }, { type: 'GPL-2.0' }] }))()[0]!.licence).toBe('MIT OR GPL-2.0');
  });
});

test('one text names every package in the bundle and in the stylesheet, and gives each licence once', () => {
  const root = project({
    'node_modules/one/package.json': pack('one'), 'node_modules/one/LICENSE': 'Same words\r\n', 'node_modules/one/index.js': '',
    'node_modules/@group/two/package.json': pack('@group/two'), 'node_modules/@group/two/LICENSE.md': 'Same words', 'node_modules/@group/two/index.js': '',
    'node_modules/look/package.json': pack('look', { license: 'ISC', exports: { './style.css': './src/style.css' } }), 'node_modules/look/LICENSE': 'Look', 'node_modules/look/src/style.css': '@plugin "plug";',
    'node_modules/plug/package.json': pack('plug'), 'node_modules/plug/LICENSE': 'Plug',
    'node_modules/unused/package.json': pack('unused', {}),
    'src/part.css': '', 'src/style.css': "@import './part.css';\n@import 'look/style.css';",
  });
  const text = notices('9.9.9', [join(root, 'node_modules/one/index.js'), join(root, 'node_modules/@group/two/index.js'), 'node:fs', 'src/cli.ts'], join(root, 'src/style.css'));
  expect(text).toContain('Lumen 9.9.9');
  expect(text).toContain('contains 4 packages');
  expect(text).toContain('@group/two 1.0.0 (MIT)\none 1.0.0 (MIT)\n');
  expect(text.split('Same words')).toHaveLength(2);
  for (const part of ['look 1.0.0 (ISC)', 'plug 1.0.0 (MIT)', 'Bun ', 'GNU LIBRARY GENERAL PUBLIC LICENSE', 'LobeHub', 'LICENSES.chromium.html']) expect(text).toContain(part);
  expect(text).not.toContain('unused');
  // Every problem is told at once.
  const broken = project({ 'node_modules/a/package.json': pack('a', {}), 'node_modules/b/package.json': pack('b', { license: 'GPL-2.0' }), 'src/style.css': '' });
  expect(() => notices('9.9.9', [join(broken, 'node_modules/a/x.js'), join(broken, 'node_modules/b/x.js')], join(broken, 'src/style.css'))).toThrow(/a 1\.0\.0 states no licence\nb 1\.0\.0 has the licence GPL-2\.0/);
});

test('the package of a file is the innermost one', () => {
  expect(packageOf('/x/node_modules/a/node_modules/@b/c/dist/i.js')).toBe('/x/node_modules/a/node_modules/@b/c');
  expect(packageOf('/x/src/i.js')).toBeUndefined();
});

test('the licences of what is inside Bun belong to one version of it, and say what has no text', () => {
  const list = { bun: '1.0.0', withoutText: [{ name: 'bare 1.0.0', licence: 'ISC', from: 'https://example.com/bare' }], parts: [{ name: 'part 2.0.0', licence: 'MPL-2.0', from: 'https://example.com/part', note: 'Its source: here', texts: [1] }], texts: ['First', 'Second'] };
  expect(inBun('1.0.0', list)).toEqual([
    { name: 'part 2.0.0, in Bun', licence: 'MPL-2.0. Its source: here', text: 'Second' },
    { name: 'Other work in Bun', licence: 'named by its authors without a text', text: 'bare 1.0.0 (ISC), https://example.com/bare' },
  ]);
  expect(() => inBun('1.0.1', list)).toThrow('is for Bun 1.0.0, and this is 1.0.1');
  // The list that ships fits the Bun that builds Lumen, and every part has a text.
  const all = inBun(Bun.version);
  expect(all.length).toBeGreaterThan(200);
  for (const { name, text } of all) expect([name, text.length > 100]).toEqual([name, true]);
});
