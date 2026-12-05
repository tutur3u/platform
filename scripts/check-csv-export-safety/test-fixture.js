/**
 * Fixture repository for the csv-export-safety guard tests: the helper with
 * its trigger, every allowlisted file still exporting CSV, every
 * line-exempt file holding only its exempt lines and every mirror holding the
 * trigger, plus the entries a test supplies.
 */
const {
  ALLOWLIST,
  LINE_EXEMPTIONS,
  MIRRORS,
  findCsvExportViolations,
} = require('../check-csv-export-safety.js');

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
  for (const [file, { lines }] of LINE_EXEMPTIONS) {
    files.set(file, lines.join('\n'));
  }
  for (const [file, source] of Object.entries(entries)) files.set(file, source);
  return files;
}

/** `file:rule` for each violation in the fixture built from `entries`. */
function rules(entries) {
  return findCsvExportViolations(fixture(entries)).map(
    ({ file, rule }) => `${file}:${rule}`
  );
}

module.exports = {
  ALLOWLIST,
  LINE_EXEMPTIONS,
  MIRRORS,
  TRIGGER,
  fixture,
  rules,
};
