const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  ALLOWLIST,
  MIRRORS,
  findCsvExportViolations,
  loadRepoFiles,
} = require('./check-csv-export-safety.js');

const HELPER = 'packages/utils/src/csv-safe.ts';
const TRIGGER =
  '/^[\\s\\u00a0\\ufeff\\p{Cc}\\p{Cf}]*[=+\\-@\\t\\r\\n\\uff1d\\uff0b\\uff0d\\uff20]/u';

function fixture(entries) {
  const files = new Map([
    [HELPER, `export const SPREADSHEET_FORMULA_TRIGGER = ${TRIGGER};\n`],
  ]);
  for (const file of ALLOWLIST.keys()) {
    files.set(file, "new Blob([csv], { type: 'text/csv' });");
  }
  for (const file of MIRRORS) {
    files.set(file, `const SPREADSHEET_FORMULA_TRIGGER = ${TRIGGER};`);
  }
  for (const [file, source] of Object.entries(entries)) files.set(file, source);
  return files;
}

function rules(entries) {
  return findCsvExportViolations(fixture(entries)).map(
    ({ file, rule }) => `${file}:${rule}`
  );
}

test('flags papaparse serialization even next to the helper', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/export.ts': [
        "import { jsonToCSV } from 'react-papaparse';",
        "import { SPREADSHEET_FORMULA_TRIGGER } from '@tuturuuu/utils/csv-safe';",
        'jsonToCSV(rows, { escapeFormulae: SPREADSHEET_FORMULA_TRIGGER });',
      ].join('\n'),
      'packages/b/src/export.ts': 'Papa.unparse(rows);',
    }),
    ['apps/a/src/export.ts:serializer', 'packages/b/src/export.ts:serializer']
  );
});

test('flags hand-rolled CSV builders and text/csv output without the helper', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/cell.ts': 'function csvCell(value) { return `"${value}"`; }',
      'apps/a/src/join.ts': [
        'const csvContent = rows.map((row) => row.join(",")).join("\\n");',
      ].join('\n'),
      'apps/a/src/blob.tsx': [
        "const blob = new Blob([body], { type: 'text/csv;charset=utf-8;' });",
      ].join('\n'),
      'apps/a/src/route.ts': [
        "return new Response(body, { headers: { 'Content-Type': 'text/csv' } });",
      ].join('\n'),
    }),
    [
      'apps/a/src/cell.ts:builder',
      'apps/a/src/join.ts:join',
      'apps/a/src/blob.tsx:csv-output',
      'apps/a/src/route.ts:csv-output',
    ]
  );
});

test('flags SheetJS and exceljs writers without the helper', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/sheet.ts': 'XLSX.utils.json_to_sheet(rows);',
      'apps/a/src/aoa.ts': 'XLSX.utils.aoa_to_sheet(rows);',
      'apps/a/src/styled.ts': "const { Workbook } = await import('exceljs');",
    }),
    [
      'apps/a/src/sheet.ts:sheet',
      'apps/a/src/aoa.ts:sheet',
      'apps/a/src/styled.ts:sheet',
    ]
  );
});

test('accepts the helper directly or through one local module', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/direct.ts': [
        "import { escapeSpreadsheetRows } from '@tuturuuu/utils/csv-safe';",
        'XLSX.utils.json_to_sheet(escapeSpreadsheetRows(rows));',
      ].join('\n'),
      'apps/a/src/lib/export.ts':
        "import { objectRowsToSafeCsv } from '@tuturuuu/utils/csv-safe';",
      'apps/a/src/relative.tsx': [
        "import { toCsv } from './lib/export';",
        "new Blob([toCsv(rows)], { type: 'text/csv' });",
      ].join('\n'),
      'apps/a/src/deep/alias.tsx': [
        "import { toCsv } from '@/lib/export';",
        "new Blob([toCsv(rows)], { type: 'text/csv' });",
      ].join('\n'),
      'packages/realtime/src/meet/export.ts': [
        "import { spreadsheetCsvCell } from './csv-cell';",
        'const csvText = rows.map((row) => row.map(spreadsheetCsvCell).join(","));',
      ].join('\n'),
    }),
    []
  );
});

test('ignores comma joins in files that do not build CSV', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/accept.ts': [
        "const ACCEPT = ['text/csv', '.csv', '.pdf'].join(',');",
      ].join('\n'),
    }),
    []
  );
});

test('fails when a mirror drifts or an allowlist entry goes stale', () => {
  const [mirror] = MIRRORS;
  const [allowlisted] = ALLOWLIST.keys();
  assert.deepEqual(
    rules({
      [mirror]: 'const SPREADSHEET_FORMULA_TRIGGER = /^[=+\\-@]/u;',
      [allowlisted]: 'export const unrelated = 1;',
    }),
    [`${allowlisted}:stale-entry`, `${mirror}:mirror`]
  );
});

test('flags CSV writer libraries but not fast-csv parsing', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/stringify.ts':
        "import { stringify } from 'csv-stringify/sync';",
      'apps/a/src/format.ts': "import { format } from '@fast-csv/format';",
      'apps/a/src/fast.ts': "import * as csv from 'fast-csv';",
      'apps/a/src/lazy.ts':
        "const { stringify } = await import('csv-stringify');",
      'apps/a/src/parse.ts': "import { parse, parseString } from 'fast-csv';",
      'apps/a/src/types.ts': "import type { Options } from 'csv-stringify';",
    }),
    [
      'apps/a/src/stringify.ts:csv-library',
      'apps/a/src/format.ts:csv-library',
      'apps/a/src/fast.ts:csv-library',
      'apps/a/src/lazy.ts:csv-library',
    ]
  );
});

test('traces CSV and TSV MIME constants assigned in the same file', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/blob.ts': [
        "const CSV_MIME = 'text/csv;charset=utf-8;';",
        'const mime = CSV_MIME;',
        'new Blob([body], { type: mime });',
      ].join('\n'),
      'apps/a/src/route.ts': [
        "const TSV: string = 'text/tab-separated-values';",
        "res.setHeader('Content-Disposition', 'attachment');",
        "res.setHeader('Content-Type', TSV);",
      ].join('\n'),
      'apps/a/src/literal.ts':
        "new Blob([body], { type: 'text/tab-separated-values' });",
      'apps/a/src/accept.ts': [
        "const ACCEPTED_MIME = 'text/csv';",
        "input.accept = [ACCEPTED_MIME, '.csv'].join(',');",
      ].join('\n'),
    }),
    [
      'apps/a/src/blob.ts:csv-output',
      'apps/a/src/route.ts:csv-output',
      'apps/a/src/literal.ts:csv-output',
    ]
  );
});

test('flags SheetJS DOM table writers but not sheet readers', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/book.ts': 'XLSX.utils.table_to_book(tableElement);',
      'apps/a/src/sheet.ts': 'XLSX.utils.table_to_sheet(tableElement);',
      'apps/a/src/read.ts': 'XLSX.utils.sheet_to_json(workbook.Sheets.A);',
    }),
    ['apps/a/src/book.ts:sheet', 'apps/a/src/sheet.ts:sheet']
  );
});

test('flags TSV downloads and tab joins in CSV/TSV bindings only', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/download.ts': 'link.download = `${name}.tsv`;',
      'apps/a/src/tsv.ts': [
        'const tsvContent = rows',
        "  .map((row) => row.join('\\t'))",
        "  .join('\\n');",
      ].join('\n'),
      'apps/a/src/clipboard.ts': [
        'function serializeTable(rows) {',
        "  return rows.map((row) => row.join('\\t')).join('\\n');",
        '}',
        'const csvLabel = "CSV";',
      ].join('\n'),
      'apps/a/src/cli.ts': "console.log('Usage: export < usage.tsv');",
    }),
    ['apps/a/src/download.ts:tsv', 'apps/a/src/tsv.ts:tsv']
  );
});

test('flags hand-built CSV beside a helper import', () => {
  const helperImport =
    "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";
  assert.deepEqual(
    rules({
      'apps/a/src/join.ts': [
        helperImport,
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows));',
        "const csv = rows.map((row) => row.join(',')).join('\\n');",
        "new Blob([csv], { type: 'text/csv' });",
      ].join('\n'),
      'apps/a/src/builder.ts': [
        helperImport,
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows));',
        'function csvCell(value) {',
        '  return `"${value}"`;',
        '}',
      ].join('\n'),
      'apps/a/src/inline.ts': [
        helperImport,
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows));',
        "const body = rows.map((row) => row.join(',')).join('\\n');",
        "const CSV_MIME = 'text/csv';",
        'new Blob([body], { type: CSV_MIME });',
        "new Response(rows.map((row) => row.join(',')).join('\\n'), {",
        "  headers: { 'Content-Type': 'text/csv' },",
        '});',
      ].join('\n'),
    }),
    [
      'apps/a/src/join.ts:join',
      'apps/a/src/join.ts:csv-output',
      'apps/a/src/builder.ts:builder',
      'apps/a/src/inline.ts:csv-output',
      'apps/a/src/inline.ts:csv-output',
    ]
  );
});

test('accepts CSV built through the helper, local wrappers and modules', () => {
  assert.deepEqual(
    rules({
      'apps/a/src/direct.ts': [
        "import { safeCsvField } from '@tuturuuu/utils/csv-safe';",
        '// const csv = rows.map((row) => row.join(","));',
        'const csv = rows',
        "  .map((row) => row.map((cell) => safeCsvField(cell)).join(','))",
        "  .join('\\r\\n');",
        "new Blob([csv], { type: 'text/csv' });",
      ].join('\n'),
      'apps/a/src/wrapper.ts': [
        "import { isSpreadsheetFormula } from '@tuturuuu/utils/csv-safe';",
        'export function escapeCsvCell(value) {',
        "  return isSpreadsheetFormula(value) ? `'${value}` : value;",
        '}',
        'export function buildCsv(rows) {',
        "  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\\n');",
        '}',
        "new Blob([buildCsv(rows)], { type: 'text/csv' });",
      ].join('\n'),
      'apps/a/src/lib/rows.ts': [
        "import { objectRowsToSafeCsv } from '@tuturuuu/utils/csv-safe';",
        'export const financeRowsToCsv = (rows) => objectRowsToSafeCsv(rows);',
      ].join('\n'),
      'apps/a/src/dialog.tsx': [
        "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';",
        "import { financeRowsToCsv } from './lib/rows';",
        'const csv = financeRowsToCsv(data);',
        "new Blob([csv], { type: 'text/csv;charset=utf-8;' });",
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows));',
      ].join('\n'),
    }),
    []
  );
});

test('a mirror must assign the trigger outside comments', () => {
  const [lineComment, blockComment] = MIRRORS;
  assert.deepEqual(
    rules({
      [lineComment]: [
        `// const SPREADSHEET_FORMULA_TRIGGER = ${TRIGGER};`,
        'const SPREADSHEET_FORMULA_TRIGGER = /^[=+\\-@]/u;',
      ].join('\n'),
      [blockComment]: [
        `/* const SPREADSHEET_FORMULA_TRIGGER = ${TRIGGER}; */`,
        'const SPREADSHEET_FORMULA_TRIGGER = /^=/;',
      ].join('\n'),
    }),
    [`${lineComment}:mirror`, `${blockComment}:mirror`]
  );
  assert.deepEqual(
    rules({
      [lineComment]: [
        '// Mirrors SPREADSHEET_FORMULA_TRIGGER in packages/utils.',
        'const SPREADSHEET_FORMULA_TRIGGER =',
        `  ${TRIGGER};`,
        'export const csvCell = (text) => SPREADSHEET_FORMULA_TRIGGER.test(text);',
      ].join('\n'),
    }),
    []
  );
});

test('every CSV and XLSX export in apps and packages uses the helper', () => {
  assert.deepEqual(findCsvExportViolations(loadRepoFiles()), []);
});
