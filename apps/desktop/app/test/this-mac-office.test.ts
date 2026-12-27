import assert from 'node:assert/strict';
import test from 'node:test';
import { readBoardContent } from '../src/main/this-mac/board-content.ts';
import { cleanText } from '../src/main/this-mac/fields.ts';
import {
  placeOf,
  readSheetContent,
  SHEET_MOST,
} from '../src/main/this-mac/sheet-content.ts';
import { readSlidesContent } from '../src/main/this-mac/slides-content.ts';

const sheet = (given: unknown, longest = 8_000_000) =>
  readSheetContent(given, longest, cleanText);
const slides = (given: unknown, longest = 1_000_000) =>
  readSlidesContent(given, longest, cleanText);
const board = (given: unknown, longest = 10_000_000) =>
  readBoardContent(given, longest, cleanText);

const one = {
  id: 'a',
  name: 'Trang 1',
  columnCount: 26,
  rowCount: 1000,
  cells: { B2: '=SUM(A1:A2)', A1: 'Chợ Bến Thành', A2: '40', Z1000: 'end' },
  literals: { B2: true },
};
const book = (more: object = {}, sheets: unknown[] = [one]) => ({
  format: 1,
  sheets,
  activeSheetId: 'a',
  ...more,
});
const rect = { id: 'r', type: 'rectangle', x: 0, y: -1.5 };
const drawn = (elements: unknown, more: object = {}) => ({
  format: 1,
  elements,
  appState: { viewBackgroundColor: '#ffffff', gridSize: null },
  ...more,
});

test('a workbook is kept as it is, and its rows are its text', () => {
  const { content, text } = sheet(book());
  assert.deepEqual(JSON.parse(content), book());
  assert.equal(text, 'Chợ Bến Thành\n40 =SUM(A1:A2)\nend\nTrang 1');
  // What the store gave out goes in again and stays the same.
  assert.deepEqual(sheet(content), { content, text });
});

test('an empty workbook, an empty deck and an empty board are fine', () => {
  assert.equal(
    sheet(book({}, [{ ...one, cells: {}, literals: {} }])).text,
    'Trang 1'
  );
  assert.equal(slides({ format: 1, markdown: '' }).text, '');
  assert.equal(board(drawn([])).text, '');
  assert.equal(board({ format: 1, elements: [] }).text, '');
});

test('the place of a cell is written in one way only', () => {
  assert.deepEqual(placeOf('A1'), { column: 1, row: 1 });
  assert.deepEqual(placeOf('IV100000'), { column: 256, row: 100_000 });
  for (const wrong of ['a1', 'A0', 'A01', '$A$1', 'A', '1', 'A1 ', 'AAA1', ''])
    assert.equal(placeOf(wrong), null, wrong);
});

test('a workbook that is not built like one is refused', () => {
  const long = 'x'.repeat(SHEET_MOST.cell + 1);
  const wrong: unknown[] = [
    null,
    [],
    'no JSON',
    book({ format: 2 }),
    { ...book(), format: undefined },
    book({ activeSheetId: 'b' }),
    book({}, []),
    book({}, [one, one]),
    book({}, [{ ...one, name: '' }]),
    book({}, [{ ...one, columnCount: 257 }]),
    book({}, [{ ...one, rowCount: 1.5 }]),
    book({}, [{ ...one, cells: { AA1: 'x' }, literals: {} }]),
    book({}, [{ ...one, cells: { A1001: 'x' }, literals: {} }]),
    book({}, [{ ...one, cells: { A1: 5 }, literals: {} }]),
    book({}, [{ ...one, cells: { A1: long }, literals: {} }]),
    book({}, [{ ...one, literals: { C3: true } }]),
    book(
      {},
      Array.from({ length: 33 }, (_, n) => ({ ...one, id: `${n || 'a'}` }))
    ),
  ];
  for (const given of wrong)
    assert.throws(() => sheet(given), JSON.stringify(given)?.slice(0, 80));
});

test('no more cells than the web app takes, over all sheets', () => {
  const cells = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, n) => [
        `${String.fromCharCode(65 + (n % 26))}${Math.floor(n / 26) + 1}`,
        '1',
      ])
    );
  const wide = (id: string, count: number) => ({
    ...one,
    id,
    rowCount: 100_000,
    cells: cells(count),
    literals: undefined,
  });
  const half = SHEET_MOST.cells / 2;
  assert.ok(sheet(book({}, [wide('a', half), wide('b', half)])));
  assert.throws(() => sheet(book({}, [wide('a', half), wide('b', half + 1)])));
});

test('a deck is read without the marks that give its form', () => {
  const markdown =
    '# Xin chào\n\n- một\n- hai\n\n---\n\n> two\n<!-- notes -->\nsay hello\n```js\nlet a = 1;\n```';
  const { content, text } = slides({ format: 1, markdown });
  assert.deepEqual(JSON.parse(content), { format: 1, markdown });
  assert.equal(text, 'Xin chào\nmột\nhai\ntwo\nsay hello\nlet a = 1;');
  assert.throws(() => slides({ format: 1 }));
  assert.throws(() => slides({ format: 1, markdown: 5 }));
  assert.throws(() => slides({ format: 2, markdown: '' }));
});

test('a board says what is written on it, but not what was erased', () => {
  const words = (id: string, text: string, more: object = {}) => ({
    ...rect,
    id,
    type: 'text',
    text,
    ...more,
  });
  const given = drawn([
    rect,
    words('1', 'Kế\nhoạch', { originalText: 'Kế hoạch' }),
    words('2', 'gone', { isDeleted: true }),
    words('3', 'short'),
    { ...rect, id: '4', type: 'frame', name: 'Tuần 1' },
    { ...rect, id: '5', type: 'of-a-newer-editor', new: [1, { deep: true }] },
  ]);
  const { content, text } = board(given);
  assert.deepEqual(JSON.parse(content), given);
  assert.equal(text, 'Kế hoạch\nshort\nTuần 1');
});

test('a board that is not built like one is refused', () => {
  for (const given of [
    drawn(undefined),
    drawn({}),
    drawn([null]),
    drawn([rect, rect]),
    drawn([{ ...rect, id: '' }]),
    drawn([{ ...rect, type: 5 }]),
    drawn([{ ...rect, x: null }]),
    drawn([{ ...rect, y: '1' }]),
    drawn([], { appState: [] }),
    drawn([], { files: {} }),
    drawn([], { format: 0 }),
  ])
    assert.throws(() => board(given), JSON.stringify(given));
});

test('texts are repaired everywhere, and nothing is lost by that', () => {
  const { content } = slides({ format: 1, markdown: 'a\r\nb\u0000\ud800' });
  assert.equal(JSON.parse(content).markdown, 'a\nb\ufffd');
  // Both names would become "A1".
  const twice = { ...one, cells: { 'A\u00001': 'x', A1: 'y' }, literals: {} };
  assert.throws(() => sheet(book({}, [twice])), /twice/);
  const strange = '{"format":1,"elements":[],"__proto__":{"a":1}}';
  assert.equal(board(strange).content, strange);
});

test('too long and too deep is refused, before and after the repair', () => {
  const plain = { format: 1, markdown: 'abc' };
  const { length } = JSON.stringify(plain);
  assert.ok(slides(plain, length));
  assert.throws(() => slides(plain, length - 1), /too long/);
  let deep: unknown = 1;
  for (let n = 0; n < 200; n++) deep = [deep];
  assert.throws(() => board(drawn([], { deep })), /too deep/);
});

test('the text for the search has an end', () => {
  const many = Array.from({ length: 60 }, (_, n) => [
    `A${n + 1}`,
    'é'.repeat(30_000),
  ]);
  const { text } = sheet(
    book({}, [{ ...one, cells: Object.fromEntries(many), literals: {} }])
  );
  assert.equal(text.length, 1_000_000);
});
