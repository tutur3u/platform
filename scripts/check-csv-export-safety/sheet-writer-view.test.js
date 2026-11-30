const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { codeView } = require('./code-view.js');
const { fixture } = require('./test-fixture.js');

const MATRIX_IMPORT =
  "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";
const EXCELJS = [
  "import { escapeSpreadsheetFormula } from '@tuturuuu/utils/csv-safe';",
  "const { Workbook } = await import('exceljs');",
  "const sheet = new Workbook().addWorksheet('Rows');",
];
const SAFE = 'XLSX.utils.aoa_to_sheet(escapeSpreadsheetMatrix(rows));';
/** JSX text that reads as a block comment opener. */
const JSX = 'export const Help = () => <p>apps/*</p>;';

const join = (...source) => source.join('\n');

/** `file:line` for each violation outside the fixture's own files. */
function found(entries) {
  return findCsvExportViolations(fixture(entries))
    .filter(({ file }) => file in entries)
    .map(({ file, line }) => `${file}:${line}`);
}

test('apply with a spread argument checks the spread data', () => {
  assert.deepEqual(
    found({
      'apps/a/src/args.ts': join(
        MATRIX_IMPORT,
        'utils.aoa_to_sheet.apply(...args);'
      ),
      'apps/a/src/array.ts': join(
        MATRIX_IMPORT,
        'utils.aoa_to_sheet.apply(...[null, [raw]]);'
      ),
      'apps/a/src/alias.ts': join(
        MATRIX_IMPORT,
        'const w = utils.aoa_to_sheet;',
        'w.apply(...args);'
      ),
      'apps/a/src/add.ts': join(
        MATRIX_IMPORT,
        'utils.sheet_add_aoa.apply(...args);'
      ),
      'apps/a/src/inner.ts': join(
        MATRIX_IMPORT,
        'utils.aoa_to_sheet.apply(null, [...raw]);'
      ),
      'apps/a/src/bound.ts': join(
        MATRIX_IMPORT,
        'const w = utils.aoa_to_sheet.bind(null, ...[]);',
        'w.call(...args);'
      ),
      'apps/a/src/safe.ts': join(
        MATRIX_IMPORT,
        'utils.aoa_to_sheet.apply(...[null, [escapeSpreadsheetMatrix(raw)]]);',
        'utils.aoa_to_sheet.apply(null, [escapeSpreadsheetMatrix(raw)]);',
        'utils.sheet_add_aoa.apply(null, [ws, escapeSpreadsheetMatrix(raw)]);',
        "utils.aoa_to_sheet.apply(...[null, [['Name']]]);"
      ),
    }),
    [
      'apps/a/src/args.ts:2',
      'apps/a/src/array.ts:2',
      'apps/a/src/alias.ts:3',
      'apps/a/src/add.ts:2',
      'apps/a/src/inner.ts:2',
      'apps/a/src/bound.ts:3',
    ]
  );
});

test('comment-like JSX text hides no reference, exceljs write or binding', () => {
  assert.deepEqual(
    found({
      'apps/a/src/callback.tsx': join(JSX, 'rows.map(utils.json_to_sheet);'),
      'apps/a/src/comma.tsx': join(JSX, '(0, utils.aoa_to_sheet)(raw);'),
      'apps/a/src/helper-callback.tsx': join(
        MATRIX_IMPORT,
        JSX,
        'rows.map(utils.json_to_sheet);'
      ),
      'apps/a/src/helper-comma.tsx': join(
        MATRIX_IMPORT,
        JSX,
        '(0, utils.aoa_to_sheet)(raw);'
      ),
      'apps/a/src/helper-alias.tsx': join(
        MATRIX_IMPORT,
        'const w = utils.aoa_to_sheet;',
        JSX,
        'w(raw);'
      ),
      'apps/a/src/exceljs.tsx': join(...EXCELJS, JSX, 'sheet.addRow([raw]);'),
      'apps/a/src/exceljs-value.tsx': join(
        ...EXCELJS,
        JSX,
        'sheet.getCell(1, 1).value = raw;'
      ),
      'apps/a/src/param.tsx': join(
        MATRIX_IMPORT,
        JSX,
        'function f(NaN) { utils.aoa_to_sheet(NaN); }'
      ),
      'apps/a/src/safe.tsx': join(
        MATRIX_IMPORT,
        JSX,
        'utils.aoa_to_sheet(NaN);',
        'rows.map((row) => utils.aoa_to_sheet(escapeSpreadsheetMatrix(row)));'
      ),
      'apps/a/src/safe-exceljs.tsx': join(
        ...EXCELJS,
        JSX,
        'sheet.addRow([escapeSpreadsheetFormula(raw)]);'
      ),
    }),
    [
      'apps/a/src/callback.tsx:2',
      'apps/a/src/comma.tsx:2',
      'apps/a/src/helper-callback.tsx:3',
      'apps/a/src/helper-comma.tsx:3',
      'apps/a/src/helper-alias.tsx:4',
      'apps/a/src/exceljs.tsx:5',
      'apps/a/src/exceljs-value.tsx:5',
      'apps/a/src/param.tsx:3',
    ]
  );
});

test('writer names in strings, JSX text and truthiness checks are not writes', () => {
  const mentions = [
    "const note = 'aoa_to_sheet is not used here';",
    'export const A = () => <p>Uses json_to_sheet</p>;',
    "if ('aoa_to_sheet' in utils) go();",
    "throw new Error('json_to_sheet failed');",
    'const label = `aoa_to_sheet ${count}`;',
    'if (utils.aoa_to_sheet) go();',
    'if (!utils.json_to_sheet || ready) go();',
    'go(!!XLSX.utils.aoa_to_sheet);',
    'const pick = utils.aoa_to_sheet ? 1 : 0;',
    'utils.json_to_sheet && go();',
    'while (utils.aoa_to_sheet && pending) step();',
  ];
  const entries = {};
  mentions.forEach((line, i) => {
    entries[`apps/a/src/plain-${i}.tsx`] = line;
    entries[`apps/a/src/helper-${i}.tsx`] = join(MATRIX_IMPORT, SAFE, line);
  });
  assert.deepEqual(found(entries), []);
});

test('writer references in code and comment calls are still reported', () => {
  assert.deepEqual(
    found({
      'apps/a/src/comment-call.ts': '// XLSX.utils.aoa_to_sheet(raw);',
      'apps/a/src/template.ts': 'const s = `${rows.map(utils.json_to_sheet)}`;',
      'apps/a/src/attribute.tsx':
        'export const A = () => <B onPick={utils.json_to_sheet} />;',
      'apps/a/src/or.ts': 'const w = utils.aoa_to_sheet || fallback;',
      'apps/a/src/branch.ts': 'const w = ready ? utils.aoa_to_sheet : f;',
      'apps/a/src/assign.ts': 'if ((w = utils.aoa_to_sheet)) w(raw);',
      'apps/a/src/helper-or.ts': join(
        MATRIX_IMPORT,
        'const w = utils.aoa_to_sheet || fallback;'
      ),
      'apps/a/src/helper-attribute.tsx': join(
        MATRIX_IMPORT,
        'export const A = () => <B onPick={utils.json_to_sheet} />;'
      ),
      'apps/a/src/doc-comment.ts': join(
        '/**',
        ' * Builds cells directly instead of through `aoa_to_sheet`.',
        ' */',
        'export const build = () => 1;'
      ),
    }),
    [
      'apps/a/src/comment-call.ts:1',
      'apps/a/src/template.ts:1',
      'apps/a/src/attribute.tsx:1',
      'apps/a/src/or.ts:1',
      'apps/a/src/branch.ts:1',
      'apps/a/src/assign.ts:1',
      'apps/a/src/helper-or.ts:2',
      'apps/a/src/helper-attribute.tsx:2',
    ]
  );
});

test('a unicode-escaped binding shadows the global it spells', () => {
  const write = 'utils.aoa_to_sheet([[NaN]]);';
  assert.deepEqual(
    found({
      'apps/a/src/short.ts': join(
        MATRIX_IMPORT,
        `function f(N\\u0061N) { ${write} }`
      ),
      'apps/a/src/long.ts': join(
        MATRIX_IMPORT,
        `const N\\u{61}N = raw; ${write}`
      ),
      'apps/a/src/string.ts': join(
        MATRIX_IMPORT,
        "const s = 'N\\u0061N';",
        write
      ),
    }),
    ['apps/a/src/short.ts:2', 'apps/a/src/long.ts:2']
  );
});

test('the code view blanks literals, JSX text and real comments only', () => {
  const source = join(
    "const a = 'x'; // note",
    'const b = <p>apps/*</p>;',
    'const c = `t ${d} u`; /* block */',
    'if (x) /\\/*/.test(s); keep();'
  );
  assert.equal(
    codeView(source),
    join(
      'const a =    ;        ',
      'const b = <p>      </p>;',
      'const c =     {d}   ;            ',
      'if (x) /\\/*/.test(s); keep();'
    )
  );
});
