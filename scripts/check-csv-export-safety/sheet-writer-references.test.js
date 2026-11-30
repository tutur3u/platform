const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { fixture } = require('./test-fixture.js');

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

const join = (...source) => source.join('\n');

/** `file:line` for each violation outside the fixture's own files. */
function found(entries) {
  return findCsvExportViolations(fixture(entries))
    .filter(({ file }) => file in entries)
    .map(({ file, line }) => `${file}:${line}`);
}

test('comment-like JSX text and regex literals do not hide writer calls', () => {
  const probes = {
    jsx: 'export const Help = () => <p>apps/*</p>;',
    url: 'const link = <a>http://x</a>; XLSX.utils.aoa_to_sheet(raw);',
    regex: 'if (x) /\\/*/.test(s);',
  };
  const call = 'XLSX.utils.aoa_to_sheet(raw);';
  const safeCall = 'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(raw));';
  assert.deepEqual(
    found({
      'apps/a/src/jsx.tsx': join(probes.jsx, call),
      'apps/a/src/url.tsx': probes.url,
      'apps/a/src/regex.ts': join(probes.regex, call),
      'apps/a/src/helper-jsx.tsx': join(MATRIX_IMPORT, probes.jsx, call),
      'apps/a/src/helper-url.tsx': join(MATRIX_IMPORT, probes.url),
      'apps/a/src/helper-regex.ts': join(MATRIX_IMPORT, probes.regex, call),
      'apps/a/src/safe-jsx.tsx': join(MATRIX_IMPORT, probes.jsx, safeCall),
      'apps/a/src/safe-regex.ts': join(MATRIX_IMPORT, probes.regex, safeCall),
      'apps/a/src/plain.tsx': join(probes.jsx, probes.regex),
    }),
    [
      'apps/a/src/jsx.tsx:2',
      'apps/a/src/url.tsx:1',
      'apps/a/src/regex.ts:2',
      'apps/a/src/helper-jsx.tsx:3',
      'apps/a/src/helper-url.tsx:2',
      'apps/a/src/helper-regex.ts:3',
    ]
  );
});

test('NaN, Infinity and undefined count as literals only while unbound', () => {
  const write = (word) => `XLSX.utils.aoa_to_sheet([[${word}]]);`;
  assert.deepEqual(
    found({
      'apps/a/src/param.ts': join(
        MATRIX_IMPORT,
        `function f(NaN) { ${write('NaN')} }`
      ),
      'apps/a/src/const.ts': join(
        MATRIX_IMPORT,
        'const undefined = raw;',
        write('undefined')
      ),
      'apps/a/src/import.ts': join(
        MATRIX_IMPORT,
        "import { Infinity } from './values';",
        write('Infinity')
      ),
      'apps/a/src/catch.ts': join(
        MATRIX_IMPORT,
        `try { run(); } catch (NaN) { ${write('NaN')} }`
      ),
      'apps/a/src/object.ts': join(
        MATRIX_IMPORT,
        'const { name: undefined } = row;',
        write('undefined')
      ),
      'apps/a/src/array.ts': join(
        MATRIX_IMPORT,
        'const [Infinity] = rows;',
        write('Infinity')
      ),
      'apps/a/src/arrow.ts': join(
        MATRIX_IMPORT,
        `rows.map((NaN) => ${write('NaN')});`
      ),
      'apps/a/src/bare-arrow.ts': join(
        MATRIX_IMPORT,
        `rows.map(NaN => ${write('NaN')});`
      ),
      'apps/a/src/pattern.ts': join(
        MATRIX_IMPORT,
        `rows.map(({ value: Infinity }) => ${write('Infinity')});`
      ),
      'apps/a/src/safe.ts': join(
        MATRIX_IMPORT,
        'function pick(value: string | undefined, fallback = undefined) {',
        '  if (value === undefined) return Number.NaN;',
        '  return fallback ?? Infinity;',
        '}',
        write('NaN, Infinity, -Infinity, undefined')
      ),
    }),
    [
      'apps/a/src/param.ts:2',
      'apps/a/src/const.ts:3',
      'apps/a/src/import.ts:3',
      'apps/a/src/catch.ts:2',
      'apps/a/src/object.ts:3',
      'apps/a/src/array.ts:3',
      'apps/a/src/arrow.ts:2',
      'apps/a/src/bare-arrow.ts:2',
      'apps/a/src/pattern.ts:2',
    ]
  );
});

test('reads balanced type arguments per call and at file level', () => {
  const forms = [
    'XLSX.utils.json_to_sheet<{ a: string }>(DATA);',
    'XLSX.utils.json_to_sheet<() => Row>(DATA);',
    "XLSX.utils.json_to_sheet<Record<'>', Row>>(DATA);",
    'XLSX.utils.json_to_sheet<A<B<C<D<Row>>>>>(DATA);',
    'XLSX.utils.json_to_sheet<Row /* ( */>(DATA);',
    'XLSX.utils.json_to_sheet<Row>!(DATA);',
    'XLSX.utils?.json_to_sheet?.<[Row, (r: Row) => void]>(DATA);',
  ];
  const instantiation = [
    'const toSheet = XLSX.utils.json_to_sheet<Row>;',
    'toSheet(DATA);',
  ];
  const raw = (line) => line.replace('DATA', 'raw');
  const entries = {
    'apps/a/src/raw.ts': join(
      ROWS_IMPORT,
      ...forms.map(raw),
      ...instantiation.map(raw)
    ),
    'apps/a/src/safe.ts': join(
      ROWS_IMPORT,
      ...[...forms, ...instantiation].map((line) =>
        line.replace('DATA', 'escapeSpreadsheetRows(raw)')
      )
    ),
  };
  forms.forEach((line, index) => {
    entries[`apps/a/src/file-${index}.ts`] = raw(line);
  });
  entries['apps/a/src/file-instantiation.ts'] = instantiation[0];
  assert.deepEqual(found(entries), [
    ...[2, 3, 4, 5, 6, 7, 8, 10].map((line) => `apps/a/src/raw.ts:${line}`),
    ...forms.map((_, index) => `apps/a/src/file-${index}.ts:1`),
    'apps/a/src/file-instantiation.ts:1',
  ]);
});

test('follows aliases annotated with a function type', () => {
  const alias =
    'const toSheet: (rows: Row[]) => WorkSheet = XLSX.utils.json_to_sheet;';
  assert.deepEqual(
    found({
      'apps/a/src/raw.ts': join(ROWS_IMPORT, alias, 'toSheet(raw);'),
      'apps/a/src/safe.ts': join(
        ROWS_IMPORT,
        alias,
        'toSheet(escapeSpreadsheetRows(raw));'
      ),
    }),
    ['apps/a/src/raw.ts:3']
  );
});

test('checks every argument from a spread at or before the data', () => {
  assert.deepEqual(
    found({
      'apps/a/src/raw.ts': join(
        MATRIX_IMPORT,
        'XLSX.utils.aoa_to_sheet.call(...[null, raw]);',
        'XLSX.utils.sheet_add_aoa(...[sheet, raw]);',
        'XLSX.utils.sheet_add_aoa.call(null, ...[sheet, raw]);',
        'const append = XLSX.utils.sheet_add_aoa.bind(null, ...pre);',
        "append([['Name']], raw);"
      ),
      'apps/a/src/safe.ts': join(
        MATRIX_IMPORT,
        'XLSX.utils.sheet_add_aoa(...[sheet, escapeSpreadsheetMatrix(raw)]);',
        'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(raw), ...options);',
        'XLSX.utils.sheet_add_aoa(sheet, escapeSpreadsheetMatrix(raw), ...options);'
      ),
    }),
    [2, 3, 4, 5, 6].map((line) => `apps/a/src/raw.ts:${line}`)
  );
});

test('flags writer references that are neither calls nor aliases', () => {
  assert.deepEqual(
    found({
      'apps/a/src/raw.ts': join(
        MATRIX_IMPORT,
        'const pick = wide ? XLSX.utils.aoa_to_sheet : XLSX.utils.json_to_sheet;',
        'register(custom || XLSX.utils.json_to_sheet);',
        'const wrapped = (XLSX.utils.aoa_to_sheet);',
        '(0, XLSX.utils.aoa_to_sheet)(raw);',
        'rows.map(XLSX.utils.json_to_sheet);',
        'Reflect.apply(XLSX.utils.aoa_to_sheet, null, [raw]);',
        "const bracket = XLSX.utils['aoa_to_sheet'];",
        'const toSheet = XLSX.utils.aoa_to_sheet;',
        'rows.map(toSheet);',
        'const swapped = XLSX.utils.json_to_sheet;',
        'const aoa_to_sheet = swapped;',
        'tables.map(XLSX.utils.table_to_sheet);',
        'helpers.write = XLSX.utils.aoa_to_sheet;'
      ),
      'apps/a/src/safe.ts': join(
        MATRIX_IMPORT,
        "import { aoa_to_sheet as toSheet, json_to_sheet } from 'xlsx';",
        'const { sheet_add_aoa } = XLSX.utils;',
        'toSheet(escapeSpreadsheetMatrix(raw));',
        'json_to_sheet(escapeSpreadsheetMatrix(raw));',
        'sheet_add_aoa(sheet, escapeSpreadsheetMatrix(raw));',
        "if (typeof XLSX.utils.aoa_to_sheet !== 'function') throw error;",
        'type Write = typeof XLSX.utils?.json_to_sheet;',
        'const same = toSheet === XLSX.utils.aoa_to_sheet;',
        'const labels = { aoa_to_sheet: "Rows", toSheet: 1 };',
        'const aoa_to_sheet = XLSX.utils.aoa_to_sheet;',
        'let later;',
        'later = XLSX.utils.json_to_sheet;',
        'later(escapeSpreadsheetMatrix(raw));'
      ),
      'apps/a/src/imported.ts':
        "import { aoa_to_sheet as toSheet } from 'xlsx';",
      'apps/a/src/callback.ts': 'rows.map(XLSX.utils.json_to_sheet);',
      'apps/a/src/helper-callback.ts': join(
        MATRIX_IMPORT,
        'rows.map(XLSX.utils.json_to_sheet);'
      ),
      'apps/a/src/inspected.ts':
        "if (typeof XLSX.utils.aoa_to_sheet === 'function') run();",
    }),
    [
      // Line 2's last `?:` branch defines the alias `pick`; its first is
      // handed on.
      ...[2, 3, 4, 5, 6, 7, 8, 10, 12, 12, 13, 14].map(
        (line) => `apps/a/src/raw.ts:${line}`
      ),
      'apps/a/src/imported.ts:1',
      'apps/a/src/callback.ts:1',
      'apps/a/src/helper-callback.ts:2',
    ]
  );
});

test('ends exceljs value writes at a line break that ends the statement', () => {
  assert.deepEqual(
    found({
      'apps/a/src/raw.ts': join(
        ...EXCELJS,
        'sheet.getCell(1, 1).value = raw',
        'sheet.getCell(1, 2).value = escapeSpreadsheetFormula(name)',
        'sheet.getCell(2, 1).value = raw, sheet.getCell(2, 2).value = escapeSpreadsheetFormula(name);'
      ),
      'apps/a/src/safe.ts': join(
        ...EXCELJS,
        'sheet.getCell(1, 1).value =',
        '  escapeSpreadsheetFormula(name)',
        'sheet.getRow(2).values = [',
        '  escapeSpreadsheetFormula(name),',
        ']',
        'sheet.getCell(3, 1).value = cond',
        '  ? escapeSpreadsheetFormula(a)',
        '  : escapeSpreadsheetFormula(b)'
      ),
    }),
    ['apps/a/src/raw.ts:4', 'apps/a/src/raw.ts:6']
  );
});
