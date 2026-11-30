const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { codeView } = require('./code-view.js');
const { decodeIdentifierEscapes, scanCounts } = require('./scan.js');
const { fixture } = require('./test-fixture.js');
const { isAssignedBefore, operandTarget } = require('./value-operands.js');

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

test('an escaped `$` stays template text, not a substitution', () => {
  // Each template holds the six-character escape `$` and then `{`.
  const passed = (dollar) => [
    `const a = \`${dollar}{\`;`,
    'register(utils.aoa_to_sheet);',
    'const b = `x`;',
  ];
  assert.deepEqual(
    found({
      'apps/a/src/helper.ts': join(MATRIX_IMPORT, ...passed('\\u0024')),
      'apps/a/src/no-helper.ts': join(...passed('\\u0024')),
      'apps/a/src/helper.tsx': join(MATRIX_IMPORT, ...passed('\\u0024')),
      'apps/a/src/braced.ts': join(MATRIX_IMPORT, ...passed('\\u{24}')),
      'apps/a/src/hex.ts': join(MATRIX_IMPORT, ...passed('\\x24')),
      'apps/a/src/text.ts': join(
        MATRIX_IMPORT,
        'const t = `\\u0024{utils.aoa_to_sheet}`;'
      ),
    }),
    [
      'apps/a/src/helper.ts:3',
      'apps/a/src/no-helper.ts:2',
      'apps/a/src/helper.tsx:3',
      'apps/a/src/braced.ts:3',
      'apps/a/src/hex.ts:3',
    ]
  );
  const unicodeDollars = [
    String.raw`\u0024`,
    String.raw`\u{24}`,
    String.raw`\u{0024}`,
  ];
  for (const escape of unicodeDollars) {
    assert.deepEqual(
      found({
        'apps/a/src/alias.ts': join(
          MATRIX_IMPORT,
          'const ' + escape + 'w = utils.aoa_to_sheet;',
          '$w(raw);'
        ),
        'apps/a/src/template.ts': join(MATRIX_IMPORT, ...passed(escape)),
        'apps/a/src/text.ts': join(
          MATRIX_IMPORT,
          'const text = `' + escape + '{utils.aoa_to_sheet}`;'
        ),
      }),
      ['apps/a/src/alias.ts:3', 'apps/a/src/template.ts:3']
    );
  }
  assert.equal(decodeIdentifierEscapes(String.raw`\x24`), String.raw`\x24`);
  assert.equal(decodeIdentifierEscapes('\\u0061\\u{5f}\\x31'), 'a_1');
});

test('hex-escaped bracket keys are read as their plain spelling', () => {
  assert.deepEqual(
    found({
      'apps/a/src/raw.ts': join(
        MATRIX_IMPORT,
        "utils['\\x61oa_to_sheet'](raw);"
      ),
      'apps/a/src/upper.ts': join(
        MATRIX_IMPORT,
        "utils['js\\x6Fn_to_sheet'](raw);"
      ),
      'apps/a/src/escaped.ts': join(
        MATRIX_IMPORT,
        "utils['\\x61oa_to_sheet'](escapeSpreadsheetMatrix(raw));"
      ),
      'apps/a/src/backslash.ts': join(
        MATRIX_IMPORT,
        "const text = '\\\\x61oa_to_sheet';",
        'utils.aoa_to_sheet([[text]]);'
      ),
    }),
    [
      'apps/a/src/raw.ts:2',
      'apps/a/src/upper.ts:2',
      'apps/a/src/backslash.ts:3',
    ]
  );
});

test('a writer reached through ??, ||, &&, ?: or await is an alias', () => {
  const forms = {
    nullish: 'x ?? utils.aoa_to_sheet',
    awaited: 'await utils.aoa_to_sheet',
    'nullish-await': 'x ?? await XLSX.utils.aoa_to_sheet',
    or: 'x || XLSX.utils.aoa_to_sheet',
    and: 'ok && utils?.aoa_to_sheet',
    ternary: 'ok ? custom : utils.aoa_to_sheet',
    'double-negation': '!!custom ? custom : utils.aoa_to_sheet',
    multiline: 'x ??\n  utils.aoa_to_sheet',
  };
  const entries = {};
  const expected = [];
  for (const [name, form] of Object.entries(forms)) {
    const line = 3 + (form.match(/\n/g)?.length ?? 0);
    entries[`apps/a/src/${name}-safe.ts`] = join(
      MATRIX_IMPORT,
      `const write = ${form};`,
      'write(escapeSpreadsheetMatrix(rows));'
    );
    entries[`apps/a/src/${name}-raw.ts`] = join(
      MATRIX_IMPORT,
      `const write = ${form};`,
      'write(raw);'
    );
    expected.push(`apps/a/src/${name}-raw.ts:${line}`);
  }
  entries['apps/a/src/chain-safe.ts'] = join(
    MATRIX_IMPORT,
    'const write = utils.aoa_to_sheet;',
    'const pick = fallback ?? write;',
    'pick(escapeSpreadsheetMatrix(rows));'
  );
  entries['apps/a/src/chain-raw.ts'] = join(
    MATRIX_IMPORT,
    'const write = utils.aoa_to_sheet;',
    'const pick = fallback ?? write;',
    'pick(raw);'
  );
  expected.push('apps/a/src/chain-raw.ts:4');
  // A writer in the first `?:` branch is handed on, and one after `!` is a
  // boolean; neither defines an alias.
  entries['apps/a/src/consequent.ts'] = join(
    MATRIX_IMPORT,
    'const write = !!utils.aoa_to_sheet ? utils.aoa_to_sheet : custom;',
    'write(escapeSpreadsheetMatrix(rows));'
  );
  expected.push('apps/a/src/consequent.ts:2');
  entries['apps/a/src/branches.ts'] = join(
    MATRIX_IMPORT,
    'const pick = wide ? utils.aoa_to_sheet : utils.json_to_sheet;',
    'pick(raw);'
  );
  expected.push('apps/a/src/branches.ts:2', 'apps/a/src/branches.ts:3');
  entries['apps/a/src/negated.ts'] = join(
    MATRIX_IMPORT,
    'utils.json_to_sheet(escapeSpreadsheetMatrix(rows));',
    'const missing = x && !utils.aoa_to_sheet;',
    'const absent = x ?? ! utils.json_to_sheet;',
    'if (missing || absent) missing(raw);'
  );
  entries['apps/a/src/no-helper.ts'] = join(
    'const write = x ?? utils.aoa_to_sheet;',
    'export { write };'
  );
  expected.push('apps/a/src/no-helper.ts:1');
  assert.deepEqual(found(entries).sort(), expected.sort());
});

test('a continued member chain aliases its final matching writer', () => {
  const forms = {
    multiline: 'utils.aoa_to_sheet\n  .json_to_sheet',
    asserted: 'utils.aoa_to_sheet!.json_to_sheet',
    bind: 'utils.aoa_to_sheet.bind.json_to_sheet',
  };
  for (const [name, form] of Object.entries(forms)) {
    const file = 'apps/a/src/' + name + '.ts';
    assert.deepEqual(
      found({
        [file]: join(
          MATRIX_IMPORT,
          'const write = ' + form + ';',
          'write(escapeSpreadsheetMatrix(rows));'
        ),
      }),
      [file + ':2']
    );
  }
});

test('long value operand chains take a bounded number of scan steps', () => {
  for (const count of [2, 16, 24]) {
    for (const operand of ['a?b:', 'a??']) {
      for (const gap of [' ', '\n']) {
        const head = 'const write = ' + (operand + gap).repeat(count);
        for (const helper of [false, true]) {
          const source = join(
            ...(helper ? [MATRIX_IMPORT] : []),
            head + 'utils.aoa_to_sheet;',
            'write(raw);'
          );
          const line = (gap === '\n' ? count : 0) + (helper ? 3 : 1);
          scanCounts.valueOperandSteps = 0;
          assert.deepEqual(found({ 'apps/a/src/chain.ts': source }), [
            'apps/a/src/chain.ts:' + line,
          ]);
          assert.ok(
            scanCounts.valueOperandSteps >=
              (operand.length + gap.length) * count
          );
          assert.ok(scanCounts.valueOperandSteps <= 4 * source.length);
        }
      }
    }
  }
});

test('operandTarget scans long value operand chains within its own step bound', () => {
  const target = /aoa_to_sheet/y;
  const assignment = 'const write =';
  for (const count of [16, 24]) {
    for (const operand of ['a?b: ', 'a?? ']) {
      const chain = operand.repeat(count);
      const before = assignment + ' ' + chain + 'utils.';
      const source = before + 'aoa_to_sheet;';
      scanCounts.valueOperandSteps = 0;
      assert.deepEqual(
        operandTarget(source, assignment.length, target, { members: true }),
        [before.length, source.length - 1]
      );
      assert.ok(scanCounts.valueOperandSteps >= chain.length);
      assert.ok(
        scanCounts.valueOperandSteps <= source.length - assignment.length
      );
    }
  }
});

test('isAssignedBefore scans long value operand chains within its own step bound', () => {
  const assignment = 'const write =';
  for (const count of [16, 24]) {
    for (const operand of ['a?b: ', 'a?? ']) {
      const chain = operand.repeat(count);
      const before = assignment + ' ' + chain + 'utils.';
      scanCounts.valueOperandSteps = 0;
      assert.equal(isAssignedBefore(before), true);
      assert.ok(scanCounts.valueOperandSteps >= chain.length);
      assert.ok(
        scanCounts.valueOperandSteps <= before.length - assignment.length
      );
    }
  }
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
