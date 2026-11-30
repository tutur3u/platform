const assert = require('node:assert/strict');
const { test } = require('node:test');
const { rules } = require('./test-fixture.js');

const MATRIX_IMPORT =
  "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";
const ROWS_IMPORT =
  "import { escapeSpreadsheetRows } from '@tuturuuu/utils/csv-safe';";
const FORMULA_IMPORT =
  "import { escapeSpreadsheetFormula } from '@tuturuuu/utils/csv-safe';";

const lines = (...source) => source.join('\n');
const repeat = (file, count) => Array(count).fill(`${file}:sheet`);

test('flags SheetJS writers given raw data beside a helper import', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/aoa.ts': lines(
        MATRIX_IMPORT,
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(summary));',
        'XLSX.utils.aoa_to_sheet(rows);'
      ),
      'apps/a/src/json.ts': lines(
        ROWS_IMPORT,
        'const safe = escapeSpreadsheetRows(rows);',
        'XLSX.utils.json_to_sheet(rows, { header: safe });'
      ),
      'apps/a/src/append.ts': lines(
        MATRIX_IMPORT,
        'const sheet = XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(head));',
        'XLSX.utils.sheet_add_aoa(sheet, rows, { origin: -1 });',
        'XLSX.utils.sheet_add_json(sheet, [{ name: user.name }]);'
      ),
      'apps/a/src/binding.ts': lines(
        MATRIX_IMPORT,
        "const HEADERS = ['Name'] as const;",
        'XLSX.utils.aoa_to_sheet([HEADERS]);',
        "const TITLE = 'Report';",
        'XLSX.utils.aoa_to_sheet([[TITLE]]);'
      ),
    }),
    [
      'apps/a/src/aoa.ts:sheet',
      'apps/a/src/json.ts:sheet',
      ...repeat('apps/a/src/append.ts', 2),
      ...repeat('apps/a/src/binding.ts', 2),
    ]
  );
});

test('a spread of raw data is not a literal', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/spread.ts': lines(
        MATRIX_IMPORT,
        "const HEADERS = ['Name', 'Email'];",
        'XLSX.utils.aoa_to_sheet([HEADERS, ...rows]);',
        "XLSX.utils.aoa_to_sheet([['Name'], ...rows]);",
        'XLSX.utils.aoa_to_sheet([...rows]);',
        'XLSX.utils.json_to_sheet([{ ...user }]);',
        'XLSX.utils.aoa_to_sheet(...args);'
      ),
    }),
    repeat('apps/a/src/spread.ts', 5)
  );
});

test('accepts SheetJS writers given escaped data or inline literals', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/aoa.ts': lines(
        MATRIX_IMPORT,
        'const safeRows = escapeSpreadsheetMatrix(rows);',
        'XLSX.utils.aoa_to_sheet(safeRows, { cellDates: true });',
        "XLSX.utils.aoa_to_sheet([['Total', 3, -1], [true, null, undefined]]);",
        "XLSX.utils.aoa_to_sheet([['Name'], ...escapeSpreadsheetMatrix(rows)]);"
      ),
      'apps/a/src/json.ts': lines(
        ROWS_IMPORT,
        'const sheet = XLSX.utils.json_to_sheet(escapeSpreadsheetRows(rows));',
        'XLSX.utils.sheet_add_json(sheet, escapeSpreadsheetRows(more));',
        "XLSX.utils.sheet_add_aoa(sheet, [['Total']], { origin: -1 });"
      ),
    }),
    []
  );
});

test('follows optional calls, bracket access, renames and aliases', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/raw.ts': lines(
        MATRIX_IMPORT,
        'XLSX.utils?.aoa_to_sheet?.(rows);',
        "XLSX.utils['json_to_sheet'](rows);",
        'const { aoa_to_sheet: toSheet } = XLSX.utils;',
        'toSheet(rows);',
        'const addAoa = XLSX.utils.sheet_add_aoa;',
        'addAoa(sheet, rows);'
      ),
      'apps/a/src/safe.ts': lines(
        MATRIX_IMPORT,
        'XLSX.utils?.aoa_to_sheet?.(escapeSpreadsheetMatrix(rows));',
        "XLSX.utils['aoa_to_sheet'](escapeSpreadsheetMatrix(rows));",
        'const { aoa_to_sheet: toSheet } = XLSX.utils;',
        'toSheet(escapeSpreadsheetMatrix(rows));'
      ),
      'apps/a/src/optional.ts': 'XLSX.utils?.aoa_to_sheet?.(rows);',
      'apps/a/src/bracket.ts': 'XLSX.utils["json_to_sheet"](rows);',
      'apps/a/src/renamed.ts': 'const { json_to_sheet: toSheet } = XLSX.utils;',
      'apps/a/src/aliased.ts': 'const toSheet = XLSX.utils.aoa_to_sheet;',
      'apps/a/src/comment.ts': '// Rows reach aoa_to_sheet: rows stay escaped.',
    }),
    [
      ...repeat('apps/a/src/raw.ts', 4),
      'apps/a/src/optional.ts:sheet',
      'apps/a/src/bracket.ts:sheet',
      'apps/a/src/renamed.ts:sheet',
      'apps/a/src/aliased.ts:sheet',
    ]
  );
});

test('flags DOM table writers even beside a helper import', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/table.ts': lines(
        MATRIX_IMPORT,
        'XLSX.utils.table_to_sheet(escapeSpreadsheetMatrix(tableElement));',
        'XLSX.utils.table_to_book(tableElement);',
        'XLSX.utils.sheet_add_dom(sheet, tableElement);'
      ),
      'apps/a/src/dom.ts': 'XLSX.utils.sheet_add_dom(sheet, tableElement);',
    }),
    [...repeat('apps/a/src/table.ts', 3), 'apps/a/src/dom.ts:sheet']
  );
});

test('flags exceljs writes given raw values beside a helper import', () => {
  const workbook = [
    FORMULA_IMPORT,
    "const { Workbook } = await import('exceljs');",
    "const sheet = new Workbook().addWorksheet('Rows');",
  ];
  assert.deepEqual(
    rules({
      'apps/a/src/raw.ts': lines(
        ...workbook,
        'sheet.addRow(row.map(escapeSpreadsheetFormula));',
        'sheet.addRow(row);',
        'sheet.addRows(rows);',
        'sheet.addRow([...row]);',
        'sheet.addRows([...rows]);',
        'sheet.insertRow(2, row);',
        "sheet.insertRows(2, rows, 'i');",
        'sheet.spliceRows(2, 0, row);',
        'sheet.getCell(1, 1).value = user.name;',
        'sheet.getRow(2).values = [...raw];'
      ),
      'apps/a/src/safe.ts': lines(
        ...workbook,
        "sheet.addRow(['Student', 'Teacher']);",
        'sheet.addRow(row.map((cell) => escapeSpreadsheetFormula(cell)));',
        'sheet.addRows(rows.map((row) => row.map(escapeSpreadsheetFormula)));',
        'sheet.insertRow(1, row.map(escapeSpreadsheetFormula));',
        'sheet.spliceRows(3, 1);',
        'sheet.getCell(1, 1).value = escapeSpreadsheetFormula(user.name);',
        'sheet.getCell(1, 2).value = 3;',
        'if (sheet.getCell(1, 1).value === user.name) sheet.addRow([]);'
      ),
      'apps/a/src/subpath.ts': lines(
        FORMULA_IMPORT,
        "import ExcelJS from 'exceljs/dist/exceljs.min.js';",
        'sheet.addRow(row);'
      ),
      'apps/a/src/lazy.ts': "await import('exceljs/dist/es5');",
      'apps/a/src/grid.ts': lines(
        FORMULA_IMPORT,
        "new Blob([escapeSpreadsheetFormula(x)], { type: 'text/csv' });",
        'grid.addRow(row);',
        'input.value = user.name;'
      ),
    }),
    [
      ...repeat('apps/a/src/raw.ts', 9),
      'apps/a/src/subpath.ts:sheet',
      'apps/a/src/lazy.ts:sheet',
    ]
  );
});

test('a type-only helper import does not exempt an export', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/type.ts': lines(
        "import type { SpreadsheetScalar } from '@tuturuuu/utils/csv-safe';",
        'XLSX.utils.aoa_to_sheet(rows as SpreadsheetScalar[][]);'
      ),
      'apps/a/src/specifier.ts': lines(
        "import { type SpreadsheetScalar } from '@tuturuuu/utils/csv-safe';",
        'XLSX.utils.json_to_sheet(rows);'
      ),
      'apps/a/src/lib/types.ts':
        "export type { SpreadsheetScalar } from '@tuturuuu/utils/csv-safe';",
      'apps/a/src/local.ts': lines(
        "import { type SpreadsheetScalar } from './lib/types';",
        'XLSX.utils.aoa_to_sheet(rows);'
      ),
      'apps/a/src/blob.ts': lines(
        "import type { SpreadsheetScalar } from '@tuturuuu/utils/csv-safe';",
        "new Blob([body], { type: 'text/csv' });"
      ),
      'apps/a/src/blob-specifier.ts': lines(
        "import { type SpreadsheetScalar } from '@tuturuuu/utils/csv-safe';",
        "new Blob([body], { type: 'text/csv' });"
      ),
      'apps/a/src/lib/export.ts': lines(
        MATRIX_IMPORT,
        'export type Row = string[];'
      ),
      'apps/a/src/blob-local.ts': lines(
        "import type { Row } from './lib/export';",
        "new Blob([body], { type: 'text/csv' });"
      ),
      'apps/a/src/mixed.ts': lines(
        MATRIX_IMPORT.replace('{ ', '{ type SpreadsheetScalar, '),
        'const cells: SpreadsheetScalar[][] = rows;',
        'XLSX.utils.aoa_to_sheet(cells);',
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows));'
      ),
    }),
    [
      'apps/a/src/type.ts:sheet',
      'apps/a/src/specifier.ts:sheet',
      'apps/a/src/local.ts:sheet',
      'apps/a/src/blob.ts:csv-output',
      'apps/a/src/blob-specifier.ts:csv-output',
      'apps/a/src/blob-local.ts:csv-output',
      'apps/a/src/mixed.ts:sheet',
    ]
  );
});
