/**
 * Fixture repository for the csv-export-safety guard tests: the helper with
 * its trigger, every allowlisted file still exporting CSV and every mirror
 * holding the trigger, plus the entries a test supplies.
 */
const {
  ALLOWLIST,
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
  for (const [file, source] of Object.entries(entries)) files.set(file, source);
  return files;
}

/** `file:rule` for each violation in the fixture built from `entries`. */
function rules(entries) {
  return findCsvExportViolations(fixture(entries)).map(
    ({ file, rule }) => `${file}:${rule}`
  );
}

module.exports = { ALLOWLIST, MIRRORS, TRIGGER, fixture, rules };
