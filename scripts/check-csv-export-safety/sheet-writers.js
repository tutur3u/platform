/**
 * Spreadsheet writer calls in files that import the CSV-safe helper, for
 * scripts/check-csv-export-safety.js. Importing the helper does not escape a
 * sheet: each write must receive escaped data. Reported as `sheet`:
 *
 * - SheetJS `aoa_to_sheet` / `json_to_sheet` (first argument) and
 *   `sheet_add_aoa` / `sheet_add_json` (second argument), reached as
 *   `utils.f(`, `utils?.f?.(`, `utils['f'](`, a renamed destructuring
 *   `{ f: alias }` or a `const alias = utils.f;` alias;
 * - in a file that loads `exceljs` (or an `exceljs/...` subpath): `addRow` /
 *   `addRows` (first argument), `insertRow` / `insertRows` (second),
 *   `spliceRows` (third onward) and `.value =` / `.values =` assignments;
 * - every `table_to_sheet` / `table_to_book` / `sheet_add_dom` call: they
 *   read a DOM table, whose text the helper cannot escape first.
 *
 * A write passes when its data mentions an escaped name (a helper import or
 * a binding the caller's fixpoint marks as escaped), or when it is an inline
 * literal with no identifier at all. Mentioning an escaped name counts for the
 * whole argument, so `[...safe, ...raw]` passes. Not traced: computed member
 * names (`utils[name]`), aliases taken through bracket access, exceljs cell
 * writes outside a `.value(s) =` assignment, and worksheets passed in from
 * other modules.
 */
const {
  callArguments,
  escapeRegExp,
  lineOf,
  statementEnd,
  stripLiterals,
} = require('./scan.js');

/** SheetJS writer -> index of its data argument. */
const DATA_WRITERS = new Map([
  ['aoa_to_sheet', 0],
  ['json_to_sheet', 0],
  ['sheet_add_aoa', 1],
  ['sheet_add_json', 1],
]);
const DOM_WRITERS = ['table_to_sheet', 'table_to_book', 'sheet_add_dom'];
const WRITER_NAMES = [...DATA_WRITERS.keys(), ...DOM_WRITERS].join('|');
const OPTIONAL_CALL = String.raw`\s*(?:\?\.\s*)?\(`;
const WRITER_CALL = new RegExp(
  String.raw`(?:(?<![\w$])(${WRITER_NAMES})|\[\s*(['"\x60])(${WRITER_NAMES})\2\s*\])${OPTIONAL_CALL}`,
  'g'
);
const RENAMED = new RegExp(
  String.raw`(?<![\w$])(${WRITER_NAMES})\s*:\s*([A-Za-z_$][\w$]*)\s*[,}=]`,
  'g'
);
const ALIASED = new RegExp(
  String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[\w$.?\s]*?(?<![\w$])(${WRITER_NAMES})\s*;`,
  'g'
);

const EXCELJS_IMPORT = /['"]exceljs(?:\/[^'"]*)?['"]/;
/** exceljs row writer -> index of its first data argument; later ones count. */
const EXCELJS_WRITERS = new Map([
  ['addRow', [0, 1]],
  ['addRows', [0, 1]],
  ['insertRow', [1, 2]],
  ['insertRows', [1, 2]],
  ['spliceRows', [2, Infinity]],
]);
const EXCELJS_CALL = new RegExp(
  String.raw`\.(${[...EXCELJS_WRITERS.keys()].join('|')})${OPTIONAL_CALL}`,
  'g'
);
const EXCELJS_ASSIGNMENT = /\.values?\s*(?:\+=|=(?![=>]))/g;

const LITERAL_WORDS = new Set(['true', 'false', 'null', 'undefined']);
/** Identifiers, skipping property names after a single `.` but not `...`. */
const IDENTIFIER = /(?<![\w$])(?<!(?<!\.\.)\.)[A-Za-z_$][\w$]*/g;

/** An inline literal: no identifier outside string and regex literals. */
function isInlineLiteral(text) {
  const identifiers = stripLiterals(text).match(IDENTIFIER) ?? [];
  return identifiers.every((name) => LITERAL_WORDS.has(name));
}

/** Local names bound to a SheetJS writer, mapped to that writer. */
function writerAliases(code) {
  const aliases = new Map();
  for (const [, writer, alias] of code.matchAll(RENAMED)) {
    aliases.set(alias, writer);
  }
  for (const [, alias, writer] of code.matchAll(ALIASED)) {
    aliases.set(alias, writer);
  }
  return aliases;
}

/**
 * `['sheet', line]` for each write whose data is neither escaped nor an
 * inline literal, and for every DOM table writer call.
 *
 * @param {string} code comment-free source
 * @param {(text: string) => boolean} isEscaped whether text mentions an
 *   escaped name
 */
function sheetWriterSignals(code, isEscaped) {
  const signals = [];
  const report = (index) => signals.push(['sheet', lineOf(code, index)]);
  const checkCall = (match, writer) => {
    if (DOM_WRITERS.includes(writer)) return report(match.index);
    const paren = match.index + match[0].length - 1;
    const range = EXCELJS_WRITERS.get(writer) ?? [
      DATA_WRITERS.get(writer),
      DATA_WRITERS.get(writer) + 1,
    ];
    const data = callArguments(code, paren)
      .slice(...range)
      .join(',');
    if (!isEscaped(data) && !isInlineLiteral(data)) report(match.index);
  };

  for (const match of code.matchAll(WRITER_CALL)) {
    checkCall(match, match[1] ?? match[3]);
  }
  for (const [alias, writer] of writerAliases(code)) {
    if (alias === writer) continue;
    const name = escapeRegExp(alias);
    const call = new RegExp(`(?<![\\w$.])${name}${OPTIONAL_CALL}`, 'g');
    for (const match of code.matchAll(call)) checkCall(match, writer);
  }
  if (EXCELJS_IMPORT.test(code)) {
    for (const match of code.matchAll(EXCELJS_CALL)) checkCall(match, match[1]);
    for (const match of code.matchAll(EXCELJS_ASSIGNMENT)) {
      const start = match.index + match[0].length;
      const value = code.slice(start, statementEnd(code, start, false));
      if (!isEscaped(value) && !isInlineLiteral(value)) report(match.index);
    }
  }
  return signals.sort((a, b) => a[1] - b[1]);
}

module.exports = { sheetWriterSignals };
