import { describe, expect, test } from 'bun:test';
import { XLSX } from '../src/data/document-parse';
import { extractDocument, readApart } from '../src/data/text-extract';
import { csvTable, decodeText, separatorOf } from '../src/previews/csv';
import { lookOf } from '../src/previews/read-table';
import { TABLE_LIMITS, type TablePreview } from '../src/previews/table-types';
import { arrange, cellWriter, columnWidth } from '../src/ui/lib/table-order';
import { datedWorkbook, workbook } from './office-files';

const shown = (text: string, language = 'en') => {
  const sheet = csvTable(text);
  const write = cellWriter(sheet.looks, language);
  return { sheet, write, kinds: sheet.columns.map(({ kind }) => kind), rows: sheet.rows.map((row) => row.map((cell, column) => write(cell, sheet.columns[column]!.kind === 'date'))) };
};

describe('a CSV file as a table', () => {
  test('quotes, line breaks inside a value and empty lines are read as they are meant', () => {
    const { sheet } = shown('name,note\r\n"Shelf ""Tall""","two\nlines"\r\n\r\nLamp,\r\n');
    expect(sheet.columns.map(({ name }) => name)).toEqual(['name', 'note']);
    expect(sheet.rows).toEqual([['Shelf "Tall"', 'two\nlines'], ['Lamp', '']]);
    expect({ at: sheet.at, total: sheet.total }).toEqual({ at: [2, 4], total: 2 });
  });

  test('the mark between the values is found, also when a comma stands in the numbers', () => {
    expect([separatorOf('a;b\n1,5;2\n'), separatorOf('a\tb\n1\t2'), separatorOf('a,b\n"x;y;z",2')]).toEqual([';', '\t', ',']);
    const { rows, kinds } = shown('name;amount\nRent;1250,50\nPower;310,00');
    expect(kinds).toEqual(['text', 'number']);
    expect(rows).toEqual([['Rent', '1,250.50'], ['Power', '310.00']]);
  });

  test('amounts get separators and codes, years and numbers with a leading zero do not', () => {
    const { rows, kinds } = shown('code,year,order,phone,amount\n001,2026,10001,0901234567,1250000\n002,2025,10002,0907654321,900', 'vi');
    expect(kinds).toEqual(['text', 'number', 'number', 'text', 'number']);
    expect(rows).toEqual([['001', '2026', '10001', '0901234567', '1.250.000'], ['002', '2025', '10002', '0907654321', '900']]);
  });

  test('a day is read as one only when it can be only one', () => {
    expect(shown('when\n2026-12-23\n2026-01-02').rows).toEqual([['23 Dec 2026'], ['2 Jan 2026']]);
    expect(shown('when\n23/12/2026\n02/01/2026').rows).toEqual([['23 Dec 2026'], ['2 Jan 2026']]);
    expect(shown('when\n12/23/2026 08:30\n01/02/2026 09:00').rows).toEqual([['23 Dec 2026, 08:30'], ['2 Jan 2026, 09:00']]);
    expect(shown('when\n03/04/2026\n05/06/2026').rows).toEqual([['03/04/2026'], ['05/06/2026']]);
  });

  test('a first row with numbers is a row, and a text that was cut loses its broken last row', () => {
    expect(csvTable('1,2\n3,4')).toMatchObject({ total: 2, columns: [{ name: '' }, { name: '' }] });
    expect(csvTable('a,b\nx,y\nz', { cut: true })).toMatchObject({ total: 1, rows: [['x', 'y']] });
  });

  test('what is too much is counted and left out', () => {
    const limits = { ...TABLE_LIMITS, rows: 3, columns: 2, cell: 4 };
    const sheet = csvTable(`a,b,c\n${'word-long,x,y\n'.repeat(10)}`, { limits });
    expect(sheet).toMatchObject({ total: 10, moreColumns: 1 });
    expect(sheet.rows).toEqual(Array.from({ length: 3 }, () => ['word…', 'x']));
    expect(csvTable('')).toMatchObject({ total: 0, rows: [], columns: [] });
    // One long row makes every other one as long, and those cells count, too.
    const wide = csvTable(`${'a,'.repeat(9)}a\n${'x\n'.repeat(50)}`, { limits: { ...TABLE_LIMITS, cells: 200 } });
    expect([wide.rows.length, wide.at.length, wide.total]).toEqual([20, 20, 50]);
    // A quote that never ends takes the rest, and nothing hangs.
    expect(csvTable(`a\n"${'x,\n'.repeat(1_000)}`).total).toBe(1);
  });

  test('files of older programs keep their letters', () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x42, 0]))).toBe('AB');
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
    expect(decodeText(Buffer.from('Đà Nẵng'))).toBe('Đà Nẵng');
  });
});

test('rows are filtered with or without accents, and sorted as numbers, days and words', () => {
  const { sheet, write } = shown('city,amount,when\nĐà Nẵng,900,2026-03-01\nHuế,1000,2026-01-05\nCần Thơ,,2026-02-01');
  const cities = (words: string, order?: Parameters<typeof arrange>[2]) => arrange(sheet, words, order, 'en', write).map((place) => sheet.rows[place]![0]);
  expect([cities('da nang'), cities('Đà'), cities('đa'), cities('1,000'), cities('feb')]).toEqual([['Đà Nẵng'], ['Đà Nẵng'], [], ['Huế'], ['Cần Thơ']]);
  expect(cities('', { column: 1, down: false })).toEqual(['Đà Nẵng', 'Huế', 'Cần Thơ']);
  expect(cities('', { column: 1, down: true })).toEqual(['Huế', 'Đà Nẵng', 'Cần Thơ']);
  expect(cities('', { column: 2, down: false })).toEqual(['Huế', 'Cần Thơ', 'Đà Nẵng']);
  expect(columnWidth(sheet, 0, write)).toBe('w-20');
});

test('numbers of a workbook look as Excel writes them', () => {
  const look = (format: string, value = 1234.5) => { const { scale, ...rest } = lookOf(format, value); return cellWriter([rest], 'en')([value * scale, 0], false); };
  expect([look('#,##0.00'), look('0'), look('General'), look('0.0%', 0.125), look('"$"#,##0'), look('#,##0 "kg"'), look('[$€-407]#,##0.00'), look('#,##0\\ "₫"'), look('[Red]0.0;[Blue]0.0', -2.5)])
    .toEqual(['1,234.50', '1235', '1234.5', '12.5%', '$1,235', '1,235 kg', '€1,234.50', '1,235 ₫', '-2.5']);
});

test('an Excel file becomes sheets with names, days and row numbers, apart from Lumen', async () => {
  const text = (at: string, words: string) => `<c r="${at}" t="inlineStr"><is><t>${words}</t></is></c>`;
  const file = workbook('A1', 1, '', `<row r="1">${text('A1', 'Costs of the kitchen')}</row><row r="3">${text('A3', 'Item')}${text('B3', 'Price')}</row><row r="4">${text('A4', 'Oven')}<c r="B4"><v>1200</v></c></row><row r="6">${text('A6', 'Lamp')}<c r="B6"><v>35.5</v></c></row>`);
  const { sheets, more } = await readApart<TablePreview>(Buffer.from(file), 'table:xlsx');
  expect(more).toBe(0);
  expect(sheets).toEqual([{ name: 'Costs', columns: [{ name: 'Item', kind: 'text' }, { name: 'Price', kind: 'number' }], above: ['Costs of the kitchen'], at: [4, 6], total: 2, moreColumns: 0,
    looks: [{ before: '', after: '', digits: 0, grouped: false }, { before: '', after: '', digits: 1, grouped: false }], rows: [['Oven', [1200, 0]], ['Lamp', [35.5, 1]]] }]);
  const dated = await readApart<TablePreview>(Buffer.from(datedWorkbook([[46379, 'dd/mm/yyyy'], [46380, 'dd/mm/yyyy']])), 'table:xlsx');
  expect(dated.sheets[0]).toMatchObject({ columns: [{ name: 'A', kind: 'date' }], rows: [['2026-12-23'], ['2026-12-24']] });
  // The text for search stays what it was.
  expect((await extractDocument(Buffer.from(file), XLSX)).text).toContain('Oven\t1200');
}, 30_000);

test('a damaged workbook and one that is too heavy are refused, and Lumen goes on', async () => {
  await expect(readApart(Buffer.from('PK\x03\x04 nothing'), 'table:xlsx')).rejects.toMatchObject({ code: 'data_file_invalid' });
  await expect(readApart(Buffer.from('a,b\n'.repeat(400_000)), 'table:csv', undefined, { ms: 1, bytes: 1024 ** 3 })).rejects.toMatchObject({ code: 'data_file_heavy' });
}, 30_000);

test('one cell far to the right does not make every row of a sheet as heavy as a full one', async () => {
  const count = 8_000;
  const rows = Array.from({ length: count }, (_, at) => `<row r="${at + 1}"><c r="A${at + 1}"><v>7</v></c>${at === 5 ? `<c r="GR${at + 1}"><v>9</v></c>` : ''}</row>`).join('');
  const { sheets: [sheet] } = await readApart<TablePreview>(Buffer.from(workbook('A1', 1, '', rows)), 'table:xlsx');
  expect(sheet!.total).toBe(count);
  expect(sheet!.columns).toHaveLength(200);
  expect(sheet!.rows.length).toBe(TABLE_LIMITS.cells / 200);
  expect(sheet!.at).toHaveLength(sheet!.rows.length);
}, 30_000);
