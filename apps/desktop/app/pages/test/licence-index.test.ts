import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { programsIn } from '../../packaging/programs.mjs';
import { notices } from '../release/notices';
import {
  licenceRows,
  matchingRows,
  noticeGroups,
} from '../src/ui/components/licence-index';

const line = '='.repeat(78);
const folder = mkdtempSync(join(tmpdir(), 'desktop-licences-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const put = (name: string, text: string) => {
  const file = join(folder, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};

const shared =
  'Copyright © Ví dụ\n\n  Keep  this spacing.\n<script>plain text</script>';
const headers = ['@sample/one 1.2.3 (MIT)', 'two 4.5.6 (ISC)'];
const block = (names: string[], body: string) =>
  `${line}\n${names.join('\n')}\n${line}\n\n${body}\n`;

function generated() {
  put('package.json', '{"dependencies":{"two":"4.5.6"}}');
  const files = [];
  for (const [name, version, license] of [
    ['@sample/one', '1.2.3', 'MIT'],
    ['two', '4.5.6', 'ISC'],
  ] as const) {
    const root = `node_modules/${name}`;
    put(`${root}/package.json`, JSON.stringify({ name, version, license }));
    files.push(put(`${root}/LICENSE`, shared));
  }
  put('node_modules/two/third/NOTICE', 'A second work');
  put('engine/audio/licenses/sub/part.txt', 'A helper notice');
  const engine = [
    'Open-source notices for Lumen 1.0.0',
    block(
      ['two 4.5.6 (MIT)', 'alpha 7.0.0, in Bun (BSD-3-Clause)'],
      'Engine text'
    ),
    block(
      ['Other work in Bun (named by its authors without a text)'],
      'tiny 0.2.1 (ISC), https://example.test'
    ),
  ].join('\n');
  put('engine/lumen', `code\0${engine}\0`);
  return notices({
    files,
    style: put('style.css', ''),
    programs: programsIn(folder),
  });
}

test('all generated text survives, including every alias and the engine list', () => {
  const raw = generated();
  const groups = noticeGroups(raw);
  expect(groups.map((group) => group.raw).join('')).toBe(raw);
  const rows = licenceRows(groups);
  const headings = groups.filter(({ source }) => source === 'heading');
  expect(headings).toHaveLength(1);
  expect(headings[0]?.raw).toContain('Lumen’s engine, which answers');
  const documents = groups.filter((group) => group.source !== 'heading');
  expect(new Set(rows.map((row) => row.group))).toEqual(new Set(documents));
  expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  // Five app attributions, three engine attributions and one file reference.
  expect(rows.filter(({ group }) => group.source === 'app')).toHaveLength(5);
  expect(rows.filter(({ group }) => group.source === 'engine')).toHaveLength(3);
  expect(rows).toHaveLength(9);
  expect(rows.every(({ group }) => Boolean(group.text.trim()))).toBe(true);
  expect(matchingRows(rows, 'which answers')).toEqual([]);
  expect(matchingRows(rows, 'lumen')).toHaveLength(3);
  const [one] = matchingRows(rows, 'MIT @SAMPLE/one 1.2.3');
  const [two] = matchingRows(rows, 'two ISC');
  expect(one?.group.headers).toEqual(headers);
  expect(two?.group).toBe(one?.group);
  expect(one?.group.raw).toStartWith(block(headers, shared));
  expect(one?.group.text).toStartWith(shared);
  expect(two?.version).toBe('4.5.6');
  expect(two?.licence).toBe('ISC');
  expect(matchingRows(rows, 'two 4.5.6')).toHaveLength(3);
  expect(matchingRows(rows, 'third/NOTICE')[0]?.group.text).toContain(
    'A second work'
  );
  expect(matchingRows(rows, 'audio: sub/part.txt')[0]?.group.text).toContain(
    'A helper notice'
  );
  const [engine] = matchingRows(rows, 'lumen alpha BSD');
  expect(engine?.group.source).toBe('engine');
  expect(engine?.version).toBe('7.0.0');
  expect(engine?.group.text).toContain('Engine text');
  expect(engine?.group.raw).toStartWith(`${line}\ntwo 4.5.6 (MIT)`);
  expect(engine?.group.raw).not.toContain('Lumen’s engine');
  expect(raw).toContain(headings[0]!.raw + engine!.group.raw);
  expect(matchingRows(rows, 'tiny 0.2.1')[0]?.name).toBe('Other work in Bun');
  expect(matchingRows(rows, 'LICENSES.chromium.html')[0]?.group.raw).toContain(
    'LICENSE.electron.txt'
  );
  expect(matchingRows(rows, 'lobehub/icons-static-svg')).toHaveLength(1);
  expect(matchingRows(rows, '  ')).toEqual(rows);
  expect(matchingRows(rows, 'no-such-notice')).toEqual([]);
});

test('a heading and a blank body never offer a reader or copy action', () => {
  const marker =
    'Lumen’s engine, which answers in the app. What follows is its own list.';
  const heading = `${line}\n${marker}\n${line}\n\n`;
  const empty = block(['empty 1.0.0 (MIT)'], '   ');
  const valid = block(['valid 1.0.1 (ISC)'], 'A real notice');
  for (const raw of [heading, empty, heading + empty]) {
    const groups = noticeGroups(raw);
    expect(groups.map((part) => part.raw).join('')).toBe(raw);
    expect(licenceRows(groups)).toEqual([]);
  }
  const raw = (heading + empty + '\n' + valid).replaceAll('\n', '\r\n');
  const groups = noticeGroups(raw);
  expect(groups.map((part) => part.raw).join('')).toBe(raw);
  const rows = licenceRows(groups);
  expect(rows.map(({ name }) => name)).toEqual(['valid']);
  expect(rows[0]?.group.source).toBe('engine');
  expect(rows[0]?.group.raw).toBe(valid.replaceAll('\n', '\r\n'));
});

test('duplicate labels, parentheses, rules inside text and line endings survive', () => {
  const name = 'x 1.0.0-rc.2 (sub/file) (MIT OR BSD (see text))';
  const first = block([name], `One\n\n${line}\nOrdinary rule\nTwo`);
  const last = block([name], 'Another text');
  const raw = [first, last].join('\n').replaceAll('\n', '\r\n');
  const groups = noticeGroups(raw);
  expect(groups.map(({ raw }) => raw).join('')).toBe(raw);
  const rows = licenceRows(groups);
  expect(rows).toHaveLength(2);
  expect(rows[0]?.licence).toBe('MIT OR BSD (see text)');
  expect(rows[0]?.name).toBe('x (sub/file)');
  expect(rows[0]?.version).toBe('1.0.0-rc.2');
  expect(rows[0]?.group.text).toContain('Ordinary rule');
  expect(rows[1]?.group.text).toContain('Another text');
});

test('unknown documents request the unmodified full text view', () => {
  for (const raw of [
    'A future format',
    line,
    `${line}\nnot a group\n${line}\n\ntext`,
  ])
    expect(licenceRows(noticeGroups(raw))).toEqual([]);
});
