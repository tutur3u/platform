const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { LINE_EXEMPTIONS, rules } = require('./test-fixture.js');

const ROOT = path.resolve(__dirname, '../..');
const SNIFF = 'packages/research-ingest/src/sniff.ts';
const RENDER = 'packages/research-generator/src/render/documents.ts';

/** The real file with `extra` appended, so every exempt line is present. */
function realWith(file, extra) {
  return `${fs.readFileSync(path.join(ROOT, file), 'utf8')}\n${extra}\n`;
}

test('line-exempt files pass only through their exact exempt lines', () => {
  assert.deepEqual(
    rules({
      [SNIFF]: realWith(SNIFF, ''),
      [RENDER]: realWith(RENDER, ''),
    }),
    []
  );
  assert.equal(LINE_EXEMPTIONS.size, 2);
});

test('a new CSV write elsewhere in a line-exempt file is reported', () => {
  for (const file of [SNIFF, RENDER]) {
    for (const extra of [
      "const blob = new Blob([rows.join('\\n')], { type: 'text/csv' });",
      "return new Response(body, { headers: { 'Content-Type': 'text/csv' } });",
      'const csvCell = (value) => `"${value}"`;',
      "export const header = rows.map((row) => row.join(',')).join('\\n'); const csvText = header;",
      'XLSX.utils.aoa_to_sheet(rows);',
      'Papa.unparse(rows);',
    ]) {
      const found = rules({ [file]: realWith(file, extra) });
      assert.ok(
        found.some((entry) => entry.startsWith(`${file}:`)),
        `${file} must report: ${extra}`
      );
    }
  }
});

test('a repeated exempt line is not covered twice', () => {
  const [line] = LINE_EXEMPTIONS.get(SNIFF).lines;
  // Neither copy is blanked, so the export signal is reported as well.
  assert.deepEqual(rules({ [SNIFF]: realWith(SNIFF, line) }), [
    `${SNIFF}:exemption`,
    `${SNIFF}:csv-output`,
  ]);
});

test('an exempt line that disappears or stops signalling is stale', () => {
  const [first, second] = LINE_EXEMPTIONS.get(SNIFF).lines;
  const source = fs
    .readFileSync(path.join(ROOT, SNIFF), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== first)
    .join('\n');
  assert.deepEqual(rules({ [SNIFF]: source }), [`${SNIFF}:stale-entry`]);
  assert.ok(second);
});

test('a line-exempt file that no longer exists is stale', () => {
  const { findCsvExportViolations } = require('../check-csv-export-safety.js');
  const { fixture } = require('./test-fixture.js');
  const files = fixture({});
  files.delete(RENDER);
  assert.deepEqual(
    findCsvExportViolations(files).map(({ file, rule }) => `${file}:${rule}`),
    [`${RENDER}:stale-entry`]
  );
});
