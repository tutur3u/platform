const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findCsvExportViolations } = require('../check-csv-export-safety.js');
const { lex } = require('./code-view.js');
const { closingIndex, literalEnd, scanCounts } = require('./scan.js');
const { fixture } = require('./test-fixture.js');
const { resetTypeArgEnds } = require('./writer-refs.js');

const MATRIX_IMPORT =
  "import { escapeSpreadsheetMatrix } from '@tuturuuu/utils/csv-safe';";
const FILE = 'apps/a/src/big.tsx';

/**
 * Violations in `file`, the most work counted in `scanCounts` by any of
 * `runs` runs, and the fastest run in milliseconds, which keeps the time
 * bound robust on a busy machine. Cached scan results are dropped before
 * each run, so every run, and every count, starts cold.
 */
function timed(source, { file = FILE, runs = 1 } = {}) {
  let elapsed = Infinity;
  let lines;
  const counts = { bindingLists: 0, typeArgSteps: 0 };
  for (let run = 0; run < runs; run += 1) {
    resetTypeArgEnds();
    scanCounts.bindingLists = 0;
    scanCounts.typeArgSteps = 0;
    const started = performance.now();
    const violations = findCsvExportViolations(fixture({ [file]: source }));
    elapsed = Math.min(elapsed, performance.now() - started);
    for (const key of Object.keys(counts)) {
      counts[key] = Math.max(counts[key], scanCounts[key]);
    }
    lines = violations
      .filter((violation) => violation.file === file)
      .map(({ line }) => line);
  }
  return { counts, elapsed, lines };
}

const count = (text, chars) =>
  [...text].filter((c) => chars.includes(c)).length;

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
  const { counts, elapsed, lines } = timed(source);
  assert.deepEqual(lines, [3808]);
  // Each bracket's binding list is checked once per literalWords pass (the
  // source and its comment-free code); rechecking enclosing brackets per
  // word costs millions.
  const brackets = count(source, '([{');
  assert.ok(
    counts.bindingLists <= 2 * brackets,
    `${counts.bindingLists} checks`
  );
  assert.ok(elapsed < 500, `took ${elapsed.toFixed(0)} ms`);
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
  assert.ok(elapsed < 500, `took ${elapsed.toFixed(0)} ms`);
  assert.equal(literalEnd(nested, 0), nested.length);
});

test('unclosed type argument scans stay linear in the file size', () => {
  const body = Array.from({ length: 3000 }, () => 'utils.aoa_to_sheet < x');
  for (const [source, expected] of [
    [body.join('\n'), [1]],
    [[MATRIX_IMPORT, ...body].join('\n'), body.map((_, i) => i + 2)],
  ]) {
    const { counts, elapsed, lines } = timed(source, {
      file: 'apps/a/src/compare.ts',
      runs: 3,
    });
    assert.deepEqual(lines, expected);
    // Every `<` is resolved by one scan of each text the guard reads;
    // rescanning ahead from each `<` visits thousands of characters per line.
    // The step count is the linearity check; the time bound only catches a
    // gross slowdown, with room for a loaded or efficiency core.
    assert.ok(counts.typeArgSteps > 0, 'no type argument scan ran');
    assert.ok(
      counts.typeArgSteps <= 3 * source.length,
      `${counts.typeArgSteps} steps for ${source.length} characters`
    );
    assert.ok(elapsed < 1000, `took ${elapsed.toFixed(0)} ms`);
  }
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
