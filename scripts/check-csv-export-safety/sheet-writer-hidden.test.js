const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { codeView } = require('./code-view.js');
const { fixture } = require('./test-fixture.js');

const MATRIX_IMPORT =
  "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";

const join = (...source) => source.join('\n');

/** `file:line` for each violation outside the fixture's own files. */
function found(entries) {
  return findCsvExportViolations(fixture(entries))
    .filter(({ file }) => file in entries)
    .map(({ file, line }) => `${file}:${line}`);
}

test('unicode-escaped writer names are read as their plain spelling', () => {
  assert.deepEqual(
    found({
      'apps/a/src/short.ts': join(
        MATRIX_IMPORT,
        'utils.\\u0061oa_to_sheet(raw);'
      ),
      'apps/a/src/long.ts': join(
        MATRIX_IMPORT,
        'utils.\\u{61}oa_to_sheet(raw);'
      ),
      'apps/a/src/padded.ts': join(
        MATRIX_IMPORT,
        'utils.\\u{000061}oa_to_sheet(raw);'
      ),
      'apps/a/src/middle.ts': join(
        MATRIX_IMPORT,
        'XLSX.utils.aoa_to_s\\u0068eet(raw);'
      ),
      'apps/a/src/bracket.ts': join(
        MATRIX_IMPORT,
        "utils['\\u0061oa_to_sheet'](raw);"
      ),
      'apps/a/src/alias.ts': join(
        MATRIX_IMPORT,
        'const write = utils.\\u0061oa_to_sheet;',
        'write(raw);'
      ),
      'apps/a/src/passed.ts': join(
        MATRIX_IMPORT,
        'register(utils.\\u0061oa_to_sheet);'
      ),
      'apps/a/src/no-helper.ts': join(
        'const rows = load();',
        'utils.\\u0061oa_to_sheet(rows);'
      ),
      'apps/a/src/escaped.ts': join(
        MATRIX_IMPORT,
        'utils.\\u0061oa_to_sheet(escapeSpreadsheetMatrix(raw));'
      ),
      // `\\u0061` in a string is a backslash followed by text, not an escape.
      'apps/a/src/backslash.ts': join(
        MATRIX_IMPORT,
        "const text = '\\\\u0061oa_to_sheet';",
        'utils.aoa_to_sheet([[text]]);'
      ),
    }),
    [
      'apps/a/src/short.ts:2',
      'apps/a/src/long.ts:2',
      'apps/a/src/padded.ts:2',
      'apps/a/src/middle.ts:2',
      'apps/a/src/bracket.ts:2',
      'apps/a/src/alias.ts:3',
      'apps/a/src/passed.ts:2',
      'apps/a/src/no-helper.ts:2',
      'apps/a/src/backslash.ts:3',
    ]
  );
});

test('a negated writer is a boolean, not an alias or a writer form', () => {
  assert.deepEqual(
    found({
      'apps/a/src/helper.ts': join(
        MATRIX_IMPORT,
        'const missing = !utils.aoa_to_sheet;',
        'const absent = !XLSX.utils?.json_to_sheet;',
        'if (missing || absent) missing(raw);'
      ),
      'apps/a/src/no-helper.ts': join(
        'const missing = !utils.aoa_to_sheet;',
        'export { missing };'
      ),
      'apps/a/src/asserted.ts': join(
        MATRIX_IMPORT,
        'const write = utils!.aoa_to_sheet;',
        'write(raw);'
      ),
    }),
    ['apps/a/src/asserted.ts:3']
  );
});

test('a prefix cast in a .ts file keeps the writer after it visible', () => {
  const cast = join(
    'const write = <Writer>utils.aoa_to_sheet',
    'export { write }'
  );
  assert.deepEqual(
    found({
      'apps/a/src/cast.ts': join(MATRIX_IMPORT, cast),
      'apps/a/src/no-helper.ts': cast,
      'apps/a/src/module.mts': join(MATRIX_IMPORT, cast),
    }),
    [
      'apps/a/src/cast.ts:2',
      'apps/a/src/no-helper.ts:1',
      'apps/a/src/module.mts:2',
    ]
  );
  assert.equal(codeView(cast, { jsx: false }), cast);
  assert.notEqual(codeView(cast), cast);
});

test('masking that hides a passed-on writer still checks calls', () => {
  const hazards = {
    comment: 'const Help = () => <p>Use (a) /* b</p>;',
    backtick: 'const Help = () => <p>Press ` (a)</p>;',
    regex: "if (ok) /'/.test(s) &&",
  };
  const entries = {};
  for (const [name, hazard] of Object.entries(hazards)) {
    entries[`apps/a/src/${name}.tsx`] = join(
      MATRIX_IMPORT,
      `${hazard} utils.aoa_to_sheet(raw);`,
      'utils.json_to_sheet(raw);'
    );
  }
  assert.deepEqual(found(entries), [
    'apps/a/src/comment.tsx:2',
    'apps/a/src/comment.tsx:3',
    'apps/a/src/backtick.tsx:2',
    'apps/a/src/backtick.tsx:3',
    'apps/a/src/regex.tsx:2',
    'apps/a/src/regex.tsx:3',
  ]);
});
