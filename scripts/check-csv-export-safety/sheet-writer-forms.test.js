const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { fixture, rules } = require('./test-fixture.js');

const MATRIX_IMPORT =
  "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";
const ROWS_IMPORT =
  "import { escapeSpreadsheetRows } from '@tuturuuu/utils/csv-safe';";
const FORMULA_IMPORT =
  "import { escapeSpreadsheetFormula } from '@tuturuuu/utils/csv-safe';";
const EXCELJS = [
  FORMULA_IMPORT,
  "const { Workbook } = await import('exceljs');",
  "const sheet = new Workbook().addWorksheet('Rows');",
];

const lines = (...source) => source.join('\n');
const repeat = (file, count) => Array(count).fill(`${file}:sheet`);

test('follows type arguments and non-null assertions on writer calls', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/raw.ts': lines(
        ROWS_IMPORT,
        'XLSX.utils.json_to_sheet<Row>(raw);',
        'XLSX.utils.aoa_to_sheet!(raw);',
        'XLSX.utils.json_to_sheet<Map<string, Array<Row>>>(raw);',
        'XLSX.utils.aoa_to_sheet?.<Row[]>(raw);',
        'XLSX.utils.aoa_to_sheet!<Row[]>(raw);',
        "XLSX.utils['json_to_sheet']<Row>(raw);",
        'XLSX.utils.aoa_to_sheet!.call(null, raw);'
      ),
      'apps/a/src/safe.ts': lines(
        ROWS_IMPORT,
        'XLSX.utils.json_to_sheet<Row>(escapeSpreadsheetRows(raw));',
        'XLSX.utils.json_to_sheet<Map<string, Row>>(escapeSpreadsheetRows(raw));',
        'XLSX.utils.aoa_to_sheet!(escapeSpreadsheetRows(raw));'
      ),
      'apps/a/src/generic.ts': 'XLSX.utils.json_to_sheet<Row>(raw);',
      'apps/a/src/nested.ts':
        'XLSX.utils.json_to_sheet<Record<string, Array<Row>>>(raw);',
      'apps/a/src/non-null.ts': 'XLSX.utils.aoa_to_sheet!(raw);',
    }),
    [
      ...repeat('apps/a/src/raw.ts', 7),
      'apps/a/src/generic.ts:sheet',
      'apps/a/src/nested.ts:sheet',
      'apps/a/src/non-null.ts:sheet',
    ]
  );
});

test('flags exceljs logical and bracket value assignments', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/raw.ts': lines(
        ...EXCELJS,
        'sheet.getCell(1, 1).value ??= user.name;',
        'sheet.getCell(1, 2).value ||= user.name;',
        'sheet.getCell(1, 3).value &&= user.name;',
        "sheet.getCell(1, 4)['value'] = user.name;",
        'sheet.getRow(2)["values"] = raw;',
        'sheet.getRow(3).values ??= raw;'
      ),
      'apps/a/src/safe.ts': lines(
        ...EXCELJS,
        'sheet.getCell(1, 1).value ??= escapeSpreadsheetFormula(user.name);',
        "sheet.getCell(1, 2)['value'] = 3;",
        'if (sheet.getCell(1, 1).value == user.name) sheet.addRow([]);',
        "if (sheet.getCell(1, 1)['value'] === raw) sheet.addRow([]);",
        "if (sheet.getRow(1)['values'] != raw) sheet.addRow([]);",
        'const read = (cell) => cell.value;',
        'sheet.getCell(1, 1).valueOf = raw;'
      ),
    }),
    repeat('apps/a/src/raw.ts', 6)
  );
});

test('follows call, apply and bind on writers and their aliases', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/raw.ts': lines(
        MATRIX_IMPORT,
        'XLSX.utils.aoa_to_sheet.call(null, raw);',
        'XLSX.utils.sheet_add_aoa.call(XLSX.utils, sheet, raw);',
        'XLSX.utils.aoa_to_sheet.apply(null, [raw]);',
        'XLSX.utils?.json_to_sheet?.call(null, raw);',
        'const toSheet = XLSX.utils.aoa_to_sheet;',
        'toSheet.call(null, raw);',
        'toSheet.apply(null, args);',
        'const bound = XLSX.utils.aoa_to_sheet.bind(XLSX.utils);',
        'bound(raw);',
        'const append = XLSX.utils.sheet_add_aoa.bind(null, sheet);',
        'append(raw);',
        'rows.map(XLSX.utils.json_to_sheet.bind(null));',
        'XLSX.utils.aoa_to_sheet.bind(null, raw);',
        'XLSX.utils.sheet_add_aoa.apply(null, [sheet, raw]);'
      ),
      'apps/a/src/safe.ts': lines(
        MATRIX_IMPORT,
        'XLSX.utils.aoa_to_sheet.call(null, escapeSpreadsheetMatrix(raw));',
        'XLSX.utils.sheet_add_aoa.call(null, sheet, escapeSpreadsheetMatrix(raw));',
        'XLSX.utils.aoa_to_sheet.apply(null, [escapeSpreadsheetMatrix(raw)]);',
        'const toSheet = XLSX.utils.aoa_to_sheet;',
        'toSheet.call(null, escapeSpreadsheetMatrix(raw));',
        'const bound = XLSX.utils.aoa_to_sheet.bind(XLSX.utils);',
        'bound(escapeSpreadsheetMatrix(raw));',
        'const append = XLSX.utils.sheet_add_aoa.bind(null, sheet);',
        'append(escapeSpreadsheetMatrix(raw));',
        'const head = XLSX.utils.aoa_to_sheet.bind(null, [["Name"]]);',
        'head();',
        'rows.map(head.bind(null));',
        'XLSX.utils.aoa_to_sheet.bind(null, escapeSpreadsheetMatrix(raw));'
      ),
      'apps/a/src/call.ts': 'XLSX.utils.aoa_to_sheet.call(null, raw);',
      'apps/a/src/apply.ts': 'XLSX.utils.json_to_sheet?.apply(null, args);',
      'apps/a/src/bind.ts': 'XLSX.utils.json_to_sheet.bind(null);',
    }),
    [
      ...repeat('apps/a/src/raw.ts', 11),
      'apps/a/src/call.ts:sheet',
      'apps/a/src/apply.ts:sheet',
      'apps/a/src/bind.ts:sheet',
    ]
  );
});

test('follows undeclared, unterminated and chained aliases', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/raw.ts': lines(
        MATRIX_IMPORT,
        'let write;',
        'write = XLSX.utils.aoa_to_sheet;',
        'write(raw);',
        'const loose = XLSX.utils.json_to_sheet',
        'loose(raw)',
        'const first: typeof XLSX.utils.aoa_to_sheet = XLSX.utils.aoa_to_sheet;',
        'const second = first;',
        'second(raw);',
        'const third = second.bind(null);',
        'third(raw);'
      ),
      'apps/a/src/safe.ts': lines(
        MATRIX_IMPORT,
        'let write;',
        'write = XLSX.utils.aoa_to_sheet;',
        'write(escapeSpreadsheetMatrix(raw));',
        'const second = write;',
        'second(escapeSpreadsheetMatrix(raw));',
        'const same = write === XLSX.utils.aoa_to_sheet;',
        'same(raw);'
      ),
      'apps/a/src/undeclared.ts': 'write = XLSX.utils.aoa_to_sheet;',
      'apps/a/src/loose.ts': 'const write = XLSX.utils.json_to_sheet\n',
    }),
    [
      ...repeat('apps/a/src/raw.ts', 4),
      'apps/a/src/undeclared.ts:sheet',
      'apps/a/src/loose.ts:sheet',
    ]
  );
});

test('counts object literals, type casts and NaN as inline literals', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/safe.ts': lines(
        ...EXCELJS,
        "XLSX.utils.json_to_sheet([{ name: 'A', total: 3, ok: true }]);",
        'sheet.addRow({ id: 1 });',
        "sheet.addRows([{ id: 1, label: 'x' }, { id: 2 }]);",
        "XLSX.utils.aoa_to_sheet([['Name', 'Email'] as const]);",
        "XLSX.utils.aoa_to_sheet([['Name'] as string[], ['A'] as Array<string>]);",
        "XLSX.utils.aoa_to_sheet([['Name'] satisfies readonly string[]]);",
        "XLSX.utils.aoa_to_sheet(<const>[['Name']]);",
        'XLSX.utils.aoa_to_sheet([[NaN, Infinity, -Infinity]]);',
        'sheet.getCell(1, 1).value = NaN;',
        "sheet.getCell(1, 2).value = 'Total' as const;"
      ),
      'apps/a/src/raw.ts': lines(
        ...EXCELJS,
        'XLSX.utils.json_to_sheet([{ name: user }]);',
        'XLSX.utils.json_to_sheet([{ [key]: 1 }]);',
        'XLSX.utils.json_to_sheet([{ name }]);',
        "XLSX.utils.json_to_sheet([{ id: 1, name, label: 'x' }]);",
        'sheet.addRow({ id: row.id });',
        'XLSX.utils.aoa_to_sheet([[raw] as const]);',
        'XLSX.utils.aoa_to_sheet([raw as string[]]);',
        "XLSX.utils.aoa_to_sheet([cond ? 'a' : 'b']);",
        'XLSX.utils.aoa_to_sheet([[NaNValue, InfinityRow]]);',
        'sheet.getCell(1, 1).value = <string>raw;',
        "XLSX.utils.aoa_to_sheet([[true ? raw : 'x']]);",
        'XLSX.utils.aoa_to_sheet([[1 < raw > 0]]);'
      ),
    }),
    repeat('apps/a/src/raw.ts', 12)
  );
});

test('counts sheet writer calls in comments without breaking strings', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/line.ts': '// XLSX.utils.aoa_to_sheet(rows);',
      'apps/a/src/block.ts': lines(
        '/* const write = XLSX.utils.json_to_sheet;',
        '   write(rows); */',
        'export const x = 1;'
      ),
      'apps/a/src/prose.ts': '// Rows go through aoa_to_sheet once escaped.',
      'apps/a/src/string.ts': lines(
        "const url = 'https://example.com/*';",
        'XLSX.utils.aoa_to_sheet(rows);'
      ),
      'apps/a/src/template.ts': lines(
        'const note = `// ${count}`;',
        'XLSX.utils.json_to_sheet(rows);'
      ),
    }),
    [
      'apps/a/src/line.ts:sheet',
      'apps/a/src/block.ts:sheet',
      'apps/a/src/string.ts:sheet',
      'apps/a/src/template.ts:sheet',
    ]
  );
});

test('DOM table writers get a read-then-escape fix', () => {
  const messages = (source) =>
    findCsvExportViolations(fixture({ 'apps/a/src/table.ts': source }))
      .filter(({ file }) => file === 'apps/a/src/table.ts')
      .map(({ message }) => message);
  const [dom, data] = messages(
    lines(
      MATRIX_IMPORT,
      'XLSX.utils.table_to_sheet(tableElement);',
      'XLSX.utils.aoa_to_sheet(rows);'
    )
  );
  assert.match(dom, /^DOM table writer/);
  assert.match(dom, /aoa_to_sheet\(escapeSpreadsheetMatrix\(rows\)\)/);
  assert.doesNotMatch(dom, /escapeSpreadsheetMatrix\((?:el|table)/);
  assert.match(data, /^sheet written from data/);
  assert.doesNotMatch(data, /DOM/);
});
