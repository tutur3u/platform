/**
 * Spreadsheet writer calls in files that import the CSV-safe helper, for
 * scripts/check-csv-export-safety.js. Importing the helper does not escape a
 * sheet: each write must receive escaped data. Reported as `sheet`:
 *
 * - SheetJS `aoa_to_sheet` / `json_to_sheet` (first argument) and
 *   `sheet_add_aoa` / `sheet_add_json` (second argument), reached as
 *   `utils.f(`, `utils?.f?.(`, `utils.f!(`, `utils.f<Row>(`, `utils['f'](`,
 *   `f.call(this, ...)`, `f.apply(this, args)`, a renamed destructuring
 *   `{ f: alias }` or an `alias = utils.f` assignment (declared or not, ended
 *   by `;` or a line break, optionally `.bind(...)`, and alias chains);
 * - in a file that loads `exceljs` (or an `exceljs/...` subpath): `addRow` /
 *   `addRows` (first argument), `insertRow` / `insertRows` (second),
 *   `spliceRows` (third onward) and `.value` / `.values` assignments (`=`,
 *   `+=`, `??=`, `||=`, `&&=`, also through `['value']`);
 * - every `table_to_sheet` / `table_to_book` / `sheet_add_dom` call: they
 *   read a DOM table, whose text the helper cannot escape first;
 * - a `.bind(...)` that does not bind the data and is not assigned to an
 *   alias, since its later calls are not traced.
 *
 * A write passes when its data mentions an escaped name (a helper import or
 * a binding the caller's fixpoint marks as escaped), or when it is an inline
 * literal: no identifier besides literal words, unquoted object keys and
 * type-only casts. Mentioning an escaped name counts for the whole argument,
 * so `[...safe, ...raw]` passes. A name counted as escaped may be reassigned
 * or shadowed later; the scan does not track scopes. Not traced: computed
 * member names (`utils[name]`), aliases taken through bracket access or
 * member targets (`obj.f = utils.f`), chained assignments, destructuring
 * writes (`[cell.value] = [raw]`, `({ v: cell.value } = row)`), exceljs cell
 * writes outside a `.value(s)` assignment, and worksheets passed in from other
 * modules.
 */
const {
  callArguments,
  closingIndex,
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
const NAME = String.raw`[A-Za-z_$][\w$]*`;
/** TypeScript type arguments `<...>`, balanced and nested up to three deep. */
const TYPE_ARGS = String.raw`<(?:[^<>;(){}]|<(?:[^<>;(){}]|<[^<>;(){}]*>)*>)*?>`;
/** A `.call` / `.apply` / `.bind` method (group `method`) on a reference. */
const METHOD = String.raw`(?:\s*!)?(?:\s*\??\.\s*(?<method>call|apply|bind)(?![\w$]))?`;
/** Optional `?.` and type arguments, then the call's `(`. */
const CALL_TAIL = String.raw`(?:\s*\?\.)?(?:\s*${TYPE_ARGS})?\s*\(`;
const WRITER_CALL = new RegExp(
  String.raw`(?:(?<![\w$])(?<name>${WRITER_NAMES})|\[\s*(['"\x60])(?<quoted>${WRITER_NAMES})\2\s*\])${METHOD}${CALL_TAIL}`,
  'g'
);
const RENAMED = new RegExp(
  String.raw`(?<![\w$])(${WRITER_NAMES})\s*:\s*(${NAME})\s*[,}=]`,
  'g'
);
/** `const alias =` (optionally typed) or a bare `alias =` assignment. */
const ASSIGNED = String.raw`(?:\b(?:const|let|var)\s+(${NAME})\s*(?::[^=;]+)?|(?<![\w$.])(${NAME}))\s*=\s*`;
const BIND = /^\s*\??\.\s*bind\s*\(/;
const STATEMENT_END = /^(?:\s*;|[ \t]*(?:\r?\n|$))/;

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
  String.raw`\.(${[...EXCELJS_WRITERS.keys()].join('|')})${METHOD}${CALL_TAIL}`,
  'g'
);
const EXCELJS_ASSIGNMENT =
  /(?:\.values?|\[\s*(['"`])values?\1\s*\])\s*(?:\+=|\?\?=|\|\|=|&&=|=(?![=>]))/g;

const LITERAL_WORDS = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'NaN',
  'Infinity',
]);
/** Identifiers, skipping property names after a single `.` but not `...`. */
const IDENTIFIER = /(?<![\w$])(?<!(?<!\.\.)\.)[A-Za-z_$][\w$]*/g;
const TYPE = String.raw`(?:const|(?:(?:readonly|typeof|keyof)\s+)*${NAME}(?:\.${NAME})*(?:\s*${TYPE_ARGS})?(?:\s*\[\s*\])*)`;
const TYPES = String.raw`${TYPE}(?:\s*[|&]\s*${TYPE})*`;
/** `as T` / `satisfies T` casts and `<T>` prefix casts: erased types. */
const TYPE_CAST = new RegExp(
  String.raw`(?<![\w$.])(?:as|satisfies)\s+${TYPES}|(?<=(?:^|[(\[,{:=?])\s*)<\s*${TYPES}\s*>`,
  'g'
);

/** First non-whitespace character from `index` stepping by `step`. */
function adjacent(code, index, step) {
  let i = index;
  while (/\s/.test(code[i] ?? '')) i += step;
  return code[i] ?? '';
}

/** An inline literal: no identifier outside literals, keys and casts. */
function isInlineLiteral(text) {
  const code = stripLiterals(text).replace(TYPE_CAST, (cast) =>
    ' '.repeat(cast.length)
  );
  for (const match of code.matchAll(IDENTIFIER)) {
    if (LITERAL_WORDS.has(match[0])) continue;
    const end = match.index + match[0].length;
    if (/[{,]/.test(adjacent(code, match.index - 1, -1))) {
      if (adjacent(code, end, 1) === ':') continue;
    }
    return false;
  }
  return true;
}

/**
 * Local names bound to a SheetJS writer, mapped to `{ writer, offset }`
 * where `offset` counts arguments pre-bound with `.bind`, plus the indices
 * of the references bound into those aliases.
 */
function writerAliases(code) {
  const aliases = new Map();
  const boundAt = new Set();
  for (const [, writer, alias] of code.matchAll(RENAMED)) {
    aliases.set(alias, { writer, offset: 0 });
  }
  const scan = (targets, prefix, resolve) => {
    let grew = false;
    const pattern = new RegExp(
      `${ASSIGNED}${prefix}(?<![\\w$])(${targets})(?:\\s*!)?`,
      'dg'
    );
    for (const match of code.matchAll(pattern)) {
      const alias = match[1] ?? match[2];
      const target = resolve(match[3]);
      if (!target || alias === match[3] || DATA_WRITERS.has(alias)) continue;
      if (DOM_WRITERS.includes(alias) || aliases.has(alias)) continue;
      let end = match.index + match[0].length;
      let offset = target.offset;
      const bind = BIND.exec(code.slice(end));
      if (bind) {
        const paren = end + bind[0].length - 1;
        offset += callArguments(code, paren).slice(1).length;
        end = closingIndex(code, paren) + 1;
      }
      if (!STATEMENT_END.test(code.slice(end))) continue;
      if (bind) boundAt.add(match.indices[3][0]);
      aliases.set(alias, { writer: target.writer, offset });
      grew = true;
    }
    return grew;
  };
  scan(WRITER_NAMES, String.raw`[\w$.?!\s]*?`, (writer) => ({
    writer,
    offset: 0,
  }));
  while (aliases.size > 0) {
    const names = [...aliases.keys()].map(escapeRegExp).join('|');
    if (!scan(names, '', (name) => aliases.get(name))) break;
  }
  return { aliases, boundAt };
}

/**
 * `['sheet', line]` for each write whose data is neither escaped nor an
 * inline literal, and `['sheet', line, 'dom']` for every DOM table writer
 * call.
 *
 * @param {string} code comment-free source
 * @param {(text: string) => boolean} isEscaped whether text mentions an
 *   escaped name
 */
function sheetWriterSignals(code, isEscaped) {
  const signals = [];
  const { aliases, boundAt } = writerAliases(code);
  const report = (index, kind) => {
    signals.push(['sheet', lineOf(code, index), ...(kind ? [kind] : [])]);
  };
  const checkData = (data, index) => {
    if (!isEscaped(data) && !isInlineLiteral(data)) report(index);
  };
  const checkCall = (match, writer, offset = 0) => {
    if (DOM_WRITERS.includes(writer)) return report(match.index, 'dom');
    const method = match.groups.method;
    const args = callArguments(code, match.index + match[0].length - 1);
    if (method === 'apply')
      return checkData(args.slice(1).join(','), match.index);
    const [from, to] = (
      EXCELJS_WRITERS.get(writer) ?? [
        DATA_WRITERS.get(writer),
        DATA_WRITERS.get(writer) + 1,
      ]
    ).map((index) => Math.max(0, index - offset));
    if (to === 0) return;
    const passed = method ? args.slice(1) : args;
    if (method === 'bind' && passed.length <= from) {
      if (!boundAt.has(match.index)) report(match.index);
      return;
    }
    checkData(passed.slice(from, to).join(','), match.index);
  };

  for (const match of code.matchAll(WRITER_CALL)) {
    checkCall(match, match.groups.name ?? match.groups.quoted);
  }
  for (const [alias, { writer, offset }] of aliases) {
    const name = escapeRegExp(alias);
    const call = new RegExp(`(?<![\\w$.])${name}${METHOD}${CALL_TAIL}`, 'g');
    for (const match of code.matchAll(call)) checkCall(match, writer, offset);
  }
  if (EXCELJS_IMPORT.test(code)) {
    for (const match of code.matchAll(EXCELJS_CALL)) checkCall(match, match[1]);
    for (const match of code.matchAll(EXCELJS_ASSIGNMENT)) {
      const start = match.index + match[0].length;
      checkData(
        code.slice(start, statementEnd(code, start, false)),
        match.index
      );
    }
  }
  return signals.sort((a, b) => a[1] - b[1]);
}

module.exports = {
  CALL_TAIL,
  METHOD,
  WRITER_NAMES,
  isInlineLiteral,
  sheetWriterSignals,
};
