import { describe, expect, test } from 'bun:test';
import { addRow, cutRows, dropRow, dropsLines, joinRows, joinUp, moveRow, newLines, withLine, withoutLine, writeRow } from '../src/ui/lib/line-rows';

const shown = (rows: ReturnType<typeof cutRows>) => rows.filter(({ hidden }) => !hidden);
const id = (rows: ReturnType<typeof cutRows>, index: number) => shown(rows)[index]!.id;

test('a text comes back letter for letter from its rows', () => {
  const parts = ['Draw lamps', ' ', '\n', '\r\n', '\r', '- ', '[[Ana]]', '👩🏽‍🎨', '\n\n', '\t'];
  let seed = 11;
  const next = (max: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % max; };
  for (let run = 0; run < 2_000; run++) {
    const text = Array.from({ length: next(12) }, () => parts[next(parts.length)]).join('');
    expect(joinRows(cutRows(text))).toBe(text);
    expect(shown(cutRows(text)).length).toBeGreaterThan(0);
    const names = text.replaceAll('\t', ' ; ');
    expect(joinRows(cutRows(names, true))).toBe(names);
  }
});

test('names with a semicolon between them are rows, and one that changes leaves the others as they are written', () => {
  const text = 'Fernlight; Lamps, Ltd ;Old name\nThe Studio';
  const rows = cutRows(text, true);
  expect(shown(rows).map(({ raw }) => raw)).toEqual(['Fernlight', 'Lamps, Ltd', 'Old name', 'The Studio']);
  expect(shown(cutRows(text)).length).toBe(2);
  expect(joinRows(writeRow(rows, id(rows, 1), 'Lamps, Inc').rows)).toBe('Fernlight; Lamps, Inc ;Old name\nThe Studio');
  expect(joinRows(dropRow(rows, id(rows, 2)))).toBe('Fernlight; Lamps, Ltd\nThe Studio');
  expect(joinRows(writeRow(rows, id(rows, 3), 'The Studio; Annex').rows)).toBe(`${text}; Annex`);
  const more = addRow(cutRows('A; B', true));
  expect(joinRows(writeRow(more.rows, more.at!.id, 'C').rows)).toBe('A; B\nC');
});

describe('writing in rows', () => {
  test('Enter splits a row where the caret is, and an empty row is no part of the text', () => {
    const rows = cutRows('One\r\nTwo');
    const split = writeRow(rows, id(rows, 0), 'O\nne');
    expect([joinRows(split.rows), split.at]).toEqual(['O\r\nne\r\nTwo', { id: id(split.rows, 1), caret: 0 }]);
    const end = writeRow(rows, id(rows, 1), 'Two\n');
    expect([joinRows(end.rows), shown(end.rows).length]).toEqual(['One\r\nTwo', 3]);
    expect(joinRows(writeRow(end.rows, id(end.rows, 2), 'Three').rows)).toBe('One\r\nTwo\r\nThree');
    // Enter in a row that is empty already adds none.
    expect(shown(writeRow(end.rows, id(end.rows, 2), '\n').rows).length).toBe(3);
  });

  test('pasted lines become rows, without the empty ones between them', () => {
    const rows = cutRows('One\nLast');
    const pasted = writeRow(rows, id(rows, 0), 'One a\r\n\r\nb\nc [[Ana]]');
    expect([joinRows(pasted.rows), pasted.at]).toEqual(['One a\nb\nc [[Ana]]\nLast', { id: id(pasted.rows, 2), caret: 5 }]);
  });

  test('Backspace at the start joins a row to the one above, past an empty line', () => {
    const rows = cutRows('[[Ana]]\n\nTwo');
    const joined = joinUp(rows, id(rows, 1))!;
    expect([joinRows(joined.rows).trim(), joined.at]).toEqual(['[[Ana]]Two', { id: id(rows, 0), caret: 3 }]);
    expect(joinUp(rows, id(rows, 0))).toBeNull();
  });

  test('moving keeps every word, line break and empty line', () => {
    const rows = cutRows('A\r\n\nB\nC');
    expect([joinRows(moveRow(rows, id(rows, 2), 0)), joinRows(moveRow(rows, id(rows, 0), 2)), joinRows(moveRow(rows, id(rows, 0), 3))]).toEqual(['C\r\n\nA\nB', 'B\r\n\nC\nA', 'A\r\n\nB\nC']);
  });

  test('removing and adding always leave a row to write in', () => {
    const rows = cutRows('A\nB');
    expect([joinRows(dropRow(rows, id(rows, 1))), joinRows(dropRow(rows, id(rows, 0)))]).toEqual(['A', 'B']);
    const one = cutRows('A');
    const none = dropRow(one, id(one, 0));
    expect([joinRows(none), shown(none).length]).toEqual(['', 1]);
    const more = addRow(rows);
    expect([joinRows(more.rows), addRow(more.rows).rows.length]).toEqual(['A\nB', 3]);
  });
});

describe('suggestions', () => {
  test('only lines the text does not have are new, and a known name is not new with another note', () => {
    expect(newLines('[[Ana]], editor\nMinh', '[[Ana]]\n[[ana]], boss\nMinh\n[[Bo]]\n\n[[Bo]], printer')).toEqual(['[[Bo]]']);
    expect(newLines('', 'One\r\nTwo')).toEqual(['One', 'Two']);
    expect([dropsLines('One\nTwo', 'Two\nThree'), dropsLines('Two', 'Two\nThree'), dropsLines('', 'x')]).toEqual([true, false, false]);
  });

  test('taking one adds it below, and leaving one out keeps the others', () => {
    expect([withLine('', '[[Bo]]'), withLine('One', ' Two '), withLine('One\r\nTwo\r\n', 'Three')]).toEqual(['[[Bo]]', 'One\nTwo', 'One\r\nTwo\r\nThree']);
    expect(withoutLine('One\nTwo\nThree', 'Two')).toBe('One\nThree');
  });
});
