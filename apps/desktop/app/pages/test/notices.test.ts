import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { programsIn } from '../../packaging/programs.mjs';
import { engineNotices, notices, partNotices } from '../release/notices';

const LINE = '='.repeat(78);
const app = mkdtempSync(join(tmpdir(), 'notices-'));
afterAll(() => rmSync(app, { recursive: true, force: true }));
const put = (name: string, text: string) => {
  mkdirSync(dirname(join(app, name)), { recursive: true });
  writeFileSync(join(app, name), text);
};
const OWN = `Open-source notices for Lumen 1.2.3\n\nIntroduction\n\n${LINE}\nsmall 1.0.0 (MIT)\n${LINE}\n\nA text of “small”\n`;
const engine = (...parts: string[]) => Buffer.from(parts.join(''));

test("the list in Lumen's program is read without its introduction", () => {
  const list = engineNotices(engine('\x01code\0', OWN, '\0more'));
  expect(list).toStartWith(`${LINE}\nsmall 1.0.0`);
  expect(list).toEndWith('A text of “small”\n');
});

test('a program whose list is missing, there twice or empty is refused', () => {
  const refuses = (...parts: string[]) =>
    expect(() => engineNotices(engine(...parts))).toThrow(/engine/);
  refuses('code');
  refuses(OWN);
  refuses(OWN, '\0', OWN, '\0');
  refuses('Open-source notices for Lumen 1.2.3\n\0');
});

test('a program beside the engine needs its licences', () => {
  put('engine/heard/program', 'x');
  const folder = {
    path: join(app, 'engine/heard/licenses'),
    line: 'heard, beside the engine',
  };
  expect(() => partNotices(folder)).toThrow(/heard comes without/);
  put('engine/heard/licenses/deep/ONE.txt', ' \n');
  expect(() => partNotices(folder)).toThrow(/empty licence of heard/);
  put('engine/heard/licenses/deep/ONE.txt', 'free to use');
  expect(partNotices(folder)).toEqual([
    {
      name: 'heard: deep/ONE.txt',
      licence: 'as stated below',
      text: 'free to use',
    },
  ]);
});

test('one list names the packages, the engine and what lies beside it', () => {
  put('package.json', '{"dependencies":{"base":"2.0.0"}}');
  put(
    'node_modules/base/package.json',
    '{"name":"base","version":"2.0.0","license":"MIT"}'
  );
  put('node_modules/base/LICENSE', 'The text of base');
  put('helpers/Seen.app/Contents/Resources/licences/TWO.txt', 'as you like');
  put('engine/guardian.cjs', '');
  put('engine/lumen', `code\0${OWN}\0`);
  put('style.css', '');
  const list = () =>
    notices({
      files: [],
      style: join(app, 'style.css'),
      programs: programsIn(app),
    });
  const text = list();
  const lines = text.split('\n');
  expect(programsIn(app).map(({ kind }) => kind)).toEqual([
    'package',
    'part',
    'engine',
    'part',
  ]);
  for (const { line } of programsIn(app)) expect(lines).toContain(line);
  for (const part of [
    'The text of base',
    'free to use',
    'as you like',
    'A text of “small”',
  ])
    expect(text.split(part)).toHaveLength(2);
  expect(text).toContain('Seen.app: TWO.txt (as stated below)');
  expect(text).not.toContain('Introduction');

  rmSync(join(app, 'node_modules/base/LICENSE'));
  expect(list).toThrow(/base 2\.0\.0 comes without the text/);
  put('engine/stray.dylib', '');
  expect(() => programsIn(app)).toThrow(/stray\.dylib needs a folder/);
  rmSync(join(app, 'engine/stray.dylib'));
  put('helpers/stray', '');
  expect(() => programsIn(app)).toThrow(/Only whole apps/);
});
