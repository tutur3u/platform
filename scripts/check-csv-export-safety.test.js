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

test('every CSV and XLSX export in apps and packages uses the helper', () => {
  assert.deepEqual(findCsvExportViolations(loadRepoFiles()), []);
});
