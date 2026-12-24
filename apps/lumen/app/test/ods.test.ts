import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ODS } from '../src/data/office-types';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { cell, openFile, openParts, row } from './open-files';
import { packedLast } from './slide-files';

const read = async (bytes: Buffer, limits = READ_LIMITS) => (await extractDocument(bytes, ODS, undefined, limits)).text;
const typed = (type: string, shown: string, more = '') => cell(shown, `office:value-type="${type}" ${more}`);
const sheet = (name: string, rows: string, style = 'ta1', more = '') => `<table:table table:name="${name}" table:style-name="${style}">${more}<table:table-column table:number-columns-repeated="16384"/>${rows}</table:table>`;

test('a spreadsheet is read sheet by sheet, with names, days, numbers, comments and links', async () => {
  const automatic = '<style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style><style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>';
  const text = await read(openFile('spreadsheet', [
    '<table:content-validations><table:content-validation table:name="v"><table:help-message><text:p>Pick one</text:p></table:help-message></table:content-validation></table:content-validations>',
    sheet('Chi phí', [
      `<table:table-header-rows>${row('Hạng mục', 'Ngày', 'Giá', 'Phần', 'Giờ', 'Xong')}</table:table-header-rows>`,
      row('Cần cẩu', typed('date', '02/11/26', 'office:date-value="2026-11-02"'), typed('currency', '1.200 ₫', 'office:currency="VND" office:value="1200.5"'), typed('percentage', '7%', 'office:value="0.07"'), typed('time', '26:05', 'office:time-value="PT26H05M00S"'), typed('boolean', 'TRUE', 'office:boolean-value="true"')),
      `<table:table-row table:number-rows-repeated="3">${cell('', 'table:number-columns-repeated="16384"')}</table:table-row>`,
      `<table:table-row table:number-rows-repeated="2">${cell('same', 'table:number-columns-repeated="2"')}</table:table-row>`,
      row(typed('float', '1.23', 'office:value="1.23456" table:formula="of:=1+0.23456" calcext:value-type="float"'), typed('date', 'x', 'office:date-value="2026-11-02T08:30:00"'), cell('', 'table:formula="of:=SUM([.A1:.A2])"'), typed('string', '#DIV/0!', 'office:string-value="" calcext:value-type="error"')),
      `<table:table-row>${cell('', 'table:number-columns-repeated="26"')}<table:table-cell office:value-type="string"><office:annotation><dc:creator>Mai</dc:creator><dc:date>2026-11-04</dc:date><text:p>Ask again</text:p></office:annotation><text:p>First</text:p><text:p><text:a xlink:href="https://example.com/a">offer</text:a></text:p></table:table-cell></table:table-row>`,
      `<table:table-row table:number-rows-repeated="1048000">${cell('', 'table:number-columns-repeated="16384"')}</table:table-row>`,
    ].join(''), 'ta1', '<table:shapes><draw:frame><draw:text-box><text:p>Over the cells</text:p></draw:text-box></draw:frame></table:shapes>'),
    sheet('Kept', row('Not for everybody'), 'ta2'),
    sheet("'file:///other.ods'#$A", row('Of another file')),
  ].join(''), { automatic, meta: '<dc:title>Costs 2026</dc:title>' }));
  expect(text).toBe([
    'Title: Costs 2026', 'Sheets: Chi phí (6 rows), Kept (1 row)', '',
    '# Chi phí', 'Hạng mục\tNgày\tGiá\tPhần\tGiờ\tXong', 'Cần cẩu\t2026-11-02\t1200.5 VND\t7%\t26:05\tTRUE', 'same\tsame', 'same\tsame',
    '1.23456\t2026-11-02 08:30\t=SUM([.A1:.A2]) [not calculated]\t#DIV/0!', `${'\t'.repeat(26)}First offer (https://example.com/a)`,
    'Comment (AA9, Mai, 2026-11-04): Ask again', 'Over the cells', '',
    '# Kept (hidden)', 'Not for everybody',
  ].join('\n'));
}, 30_000);

test('a comment far to the right keeps its place, and what stands there is said to be left out', async () => {
  const far = `<table:table-row>${cell('First')}${cell('', 'table:number-columns-repeated="700"')}<table:table-cell office:value-type="string"><office:annotation><text:p>Far away</text:p></office:annotation><text:p>Last</text:p></table:table-cell></table:table-row>`;
  expect(await read(openFile('spreadsheet', sheet('Wide', far + row('Next', 'row'))))).toBe('Sheets: Wide (2 rows)\nNot read: the columns after the first 100 in "Wide"\n\n# Wide\nFirst\nNext\trow\nComment (ZZ1): Far away');
}, 30_000);

test('hidden rows and columns, text under merged cells and values without shown words are said', async () => {
  const hidden = row('Two').replace('<table:table-row>', '<table:table-row table:visibility="collapse">');
  const merged = `<table:table-row>${cell('Three', 'table:number-columns-spanned="2"')}<table:covered-table-cell><text:p>Under it</text:p></table:covered-table-cell>${cell('', 'office:value-type="boolean" office:boolean-value="true"')}</table:table-row>`;
  expect(await read(openFile('spreadsheet', sheet('Costs', row('One') + hidden + merged, 'ta1', '<table:table-column table:visibility="collapse"/>'))))
    .toBe('Sheets: Costs (3 rows, 1 hidden, some columns hidden)\nNot read: text under merged cells\n\n# Costs\nOne\nTwo\nThree\t\tTRUE');
  // What does not fit into the line about the sheets is counted, and a wide sheet is still named.
  const wide = row(...Array.from({ length: 120 }, (_, at) => `c${at}`));
  const many = await read(openFile('spreadsheet', Array.from({ length: 30 }, (_, at) => sheet(`A sheet with a long name ${at + 1}`, at === 25 ? wide : row('x'))).join('')));
  const [sheets, left] = many.split('\n');
  expect(sheets).toMatch(/^Sheets: A sheet with a long name 1 \(1 row\), .*, and \d+ more$/);
  expect(left).toBe('Not read: the columns after the first 100 in "A sheet with a long name 26"');
}, 30_000);

test('a spreadsheet without words gives no text, and one that says it has a billion cells is read as far as it is kept', async () => {
  expect(await read(openFile('spreadsheet', sheet('Sheet1', row('', ''))))).toBe('');
  await expect(read(openFile('text', '<text:p>x</text:p>'))).rejects.toMatchObject({ code: 'data_file_invalid' });
  const full = `<table:table-row table:number-rows-repeated="1048576">${cell('harbour', 'table:number-columns-repeated="16384"')}</table:table-row>`;
  const text = await read(openFile('spreadsheet', sheet('Full', full.repeat(50))), { ...READ_LIMITS, ms: 20_000 });
  expect(text).toHaveLength(400_000);
  expect(text).toStartWith('Sheets: Full (1048576 rows)\nNot read: the columns after the first 100 in "Full"\n\n# Full\nharbour\tharbour');
  const { 'content.xml': content, ...rest } = openParts('spreadsheet', sheet('Many', row(typed('string', 'harbour'), typed('float', '1', 'office:value="1"')).repeat(260_000)));
  // Well below what the process may take, so a busy computer makes no difference.
  const many = await read(packedLast({ ...rest, 'content.xml': content! }), { ...READ_LIMITS, bytes: 700 * 1024 * 1024 });
  expect(many).toHaveLength(400_000);
  expect(many).toStartWith('Sheets: Many (260000 rows)');
}, 90_000);

test('rows are counted to the end, also in groups, without cells or behind what is kept, and what the sheet of another file holds is no text', async () => {
  const words = row('harbour '.repeat(20)).repeat(5_000);
  const text = await read(openFile('spreadsheet', [
    sheet('Neat', `\n  <table:table-row-group>\n    ${row('One')}\n    <table:table-row table:number-rows-repeated="3"/>\n    ${row('Two <text:span>words</text:span>')}\n  </table:table-row-group>\n  <table:table-row><table:table-cell><office:annotation><text:p>Why</text:p></office:annotation></table:table-cell></table:table-row>`),
    sheet("'file:///a.ods'#$Costs", row('Elsewhere')),
    sheet('Long', words),
    sheet('Last', row('End')),
  ].join('')));
  expect(text).toStartWith('Sheets: Neat (2 rows), Long (5000 rows), Last (1 row)\n\n# Neat\nOne\nTwo words\nComment (A6): Why\n\n# Long\nharbour');
  expect(text).not.toContain('Elsewhere');
}, 30_000);

// Made with LibreOffice from invented words.
test('a file of another program is read', async () => {
  expect(await read(readFileSync(join(import.meta.dir, 'fixtures', 'libreoffice.ods')))).toBe([
    'Sheets: b (3 rows)',
    '',
    '# b',
    'Hạng mục\tNgày\tGiá',
    'Cần cẩu\t2026-11-02\t1200.5',
    'Dầu, mỡ\t2026-11-03\t7%',
  ].join('\n'));
}, 30_000);
