import assert from 'node:assert/strict';
import test from 'node:test';
import { newSheets } from '../pages/src/ui/office/forms.ts';
import {
  MOST_CELLS,
  MOST_STEPS,
  NO_HISTORY,
  recorded,
  type SheetsHistory,
  stepped,
} from '../pages/src/ui/office/sheets/workbook-history.ts';
import {
  addWorksheet,
  createWorksheet,
  setActiveWorksheet,
  setCellSource,
  type SheetsWorkbook,
} from '../pages/src/ui/office/sheets/workbook-model.ts';

const A1 = { column: 0, row: 0 };
const at = (sheetId: string) => ({
  sheetId,
  selection: { anchor: A1, focus: A1 },
});

/** A workbook with its history, changed as the editor does it. */
function begin() {
  let book = newSheets('1');
  let history: SheetsHistory = NO_HISTORY;
  const first = book.activeSheetId;
  const change = (next: SheetsWorkbook) => {
    history = recorded(history, book, at(book.activeSheetId));
    book = next;
  };
  return {
    first,
    type: (source: string) =>
      change(setCellSource(book, book.activeSheetId, A1, source)),
    change,
    look: (id: string) => {
      book = setActiveWorksheet(book, id);
    },
    step(direction: 'undo' | 'redo') {
      const next = stepped(history, book, direction);
      if (next) ({ history, workbook: book } = next);
      return next !== null;
    },
    get book() {
      return book;
    },
    get history() {
      return history;
    },
    get cell() {
      return book.sheets[0]?.cells.A1 ?? '';
    },
  };
}

test('steps go back in order, and forward again', () => {
  const one = begin();
  for (const source of ['a', 'b', '']) one.type(source);
  const seen: string[] = [];
  while (one.step('undo')) seen.push(one.cell);
  assert.deepEqual(seen, ['b', 'a', '']);
  seen.length = 0;
  while (one.step('redo')) seen.push(one.cell);
  assert.deepEqual(seen, ['a', 'b', '']);
});

test('a new change ends what could be done again', () => {
  const one = begin();
  one.type('a');
  one.type('b');
  one.step('undo');
  one.type('c');
  assert.equal(one.step('redo'), false);
  one.step('undo');
  assert.equal(one.cell, 'a');
});

test('undo shows the sheet it changes, and a sheet that was added goes and comes', () => {
  const one = begin();
  one.type('a');
  one.change(addWorksheet(one.book, createWorksheet('b', '2')));
  one.look(one.first);
  assert.ok(one.step('undo'));
  assert.deepEqual(
    [one.book.sheets.length, one.book.activeSheetId],
    [1, one.first]
  );
  assert.ok(one.step('redo'));
  assert.deepEqual([one.book.sheets.length, one.cell], [2, 'a']);
  one.look(one.first);
  one.type('x');
  one.look('b');
  assert.ok(one.step('undo'));
  assert.deepEqual([one.book.activeSheetId, one.cell], [one.first, 'a']);
});

test('the oldest steps go first, and of a very large sheet one always stays', () => {
  const one = begin();
  for (let n = 0; n <= MOST_STEPS + 5; n++) one.type(`${n}`);
  let steps = 0;
  while (one.step('undo')) steps += 1;
  assert.equal(steps, MOST_STEPS);
  assert.equal(one.cell, '5');

  const sheet = createWorksheet('a', '1');
  const cells = Object.fromEntries(
    Array.from({ length: 200_000 }, (_, n) => [`A${n + 1}`, 'x'])
  );
  const large = { activeSheetId: 'a', sheets: [{ ...sheet, cells }] };
  let history = NO_HISTORY;
  for (let n = 0; n < 12; n++) history = recorded(history, large, at('a'));
  assert.equal(history.past.length, MOST_CELLS / 200_000);
  const huge = {
    activeSheetId: 'a',
    sheets: Array.from({ length: 11 }, () => ({ ...sheet, cells })),
  };
  assert.equal(recorded(history, huge, at('a')).past.length, 1);
});
