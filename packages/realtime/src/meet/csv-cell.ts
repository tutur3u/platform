// Mirrors SPREADSHEET_FORMULA_TRIGGER in packages/utils/src/csv-safe.ts. This
// package has no workspace runtime dependencies, so the pattern is copied, and
// scripts/check-csv-export-safety.js fails when the two copies differ.
const SPREADSHEET_FORMULA_TRIGGER =
  /^[\s\u00a0\ufeff\p{Cc}\p{Cf}]*[=+\-@\t\r\n\uff1d\uff0b\uff0d\uff20]/u;

/**
 * Spreadsheet-safe quoted CSV cell for live-poll, quiz-arena and attendance
 * exports. Text a spreadsheet would run as a formula gets an apostrophe;
 * numbers stay numeric (so -42 is not escaped), as in the shared helper.
 */
export function spreadsheetCsvCell(value: string | number) {
  const text = String(value);
  const safe =
    typeof value === 'string' && SPREADSHEET_FORMULA_TRIGGER.test(text)
      ? `'${text}`
      : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
