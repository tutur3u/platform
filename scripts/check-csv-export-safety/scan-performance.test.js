const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { lex } = require('./code-view.js');
const { closingIndex, literalEnd } = require('./scan.js');
const { fixture } = require('./test-fixture.js');

const MATRIX_IMPORT =
  "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";
const FILE = 'apps/a/src/big.tsx';

/** Violations in `FILE` and the milliseconds the guard took. */
function timed(source) {
  const started = performance.now();
  const violations = findCsvExportViolations(fixture({ [FILE]: source }));
  return {
    elapsed: performance.now() - started,
    lines: violations
      .filter(({ file }) => file === FILE)
      .map(({ line }) => line),
  };
}

test('literal words stay linear in occurrences and nesting depth', () => {
  const cells = Array.from(
    { length: 3800 },
    () => '    <Cell value={row.v ?? undefined} />'
  );
  const deep = `${'[{('.repeat(1700)}${'NaN,'.repeat(8000)}${')}]'.repeat(1700)}`;
  const source = [
    MATRIX_IMPORT,
    'XLSX.utils.aoa_to_sheet([[undefined, NaN]]);',
    'export function Table({ rows }) {',
    '  return (<div>{rows.map((row) => (<>',
    ...cells,
    '  </>))}</div>);',
    '}',
    deep,
    'XLSX.utils.aoa_to_sheet(raw);',
  ].join('\n');
  assert.ok(source.length > 190_000, `${source.length} bytes`);
  const { elapsed, lines } = timed(source);
  assert.deepEqual(lines, [3808]);
  assert.ok(elapsed < 2000, `took ${elapsed.toFixed(0)} ms`);
});

test('deeply nested template literals scan without exhausting the stack', () => {
  const nested = `${'`${'.repeat(3000)}undefined${'}`'.repeat(3000)}`;
  const { elapsed, lines } = timed(
    [
      MATRIX_IMPORT,
      `const t = ${nested};`,
      'XLSX.utils.aoa_to_sheet(raw);',
    ].join('\n')
  );
  assert.deepEqual(lines, [3]);
  assert.ok(elapsed < 2000, `took ${elapsed.toFixed(0)} ms`);
  assert.equal(literalEnd(nested, 0), nested.length);
});

test('lex pairs every code bracket as closingIndex does', () => {
  const code = [
    'const a = f(x, [1, { b: (c) }], `t ${g({ h: `${[i]}` })} (`);',
    "const s = '(' + /[(]/.source; // (",
    'if (y) { z(/* ) */ w); }',
    'k(( m );',
  ].join('\n');
  const { pairs } = lex(code);
  let checked = 0;
  for (let open = 0; open < code.length; open += 1) {
    if (pairs[open] === -1) continue;
    assert.equal(pairs[open], closingIndex(code, open), `bracket at ${open}`);
    checked += 1;
  }
  assert.equal(checked, 14);
});
