/**
 * Spreadsheet writer calls in files that import the CSV-safe helper, for
 * scripts/check-csv-export-safety.js. Importing the helper does not escape a
 * sheet: each write must receive escaped data. Reported as `sheet`:
 *
 * - SheetJS `aoa_to_sheet` / `json_to_sheet` (first argument) and
 *   `sheet_add_aoa` / `sheet_add_json` (second argument), reached as
 *   `utils.f(`, `utils?.f?.(`, `utils.f!(`, `utils.f<Row>(` (any balanced
 *   type arguments), `utils['f'](`, `f.call(this, ...)`,
 *   `f.apply(this, args)` (also `f.apply(...args)`), a renamed
 *   destructuring `{ f: alias }`, an `import { f as alias }` or an
 *   `alias = utils.f` assignment (declared, typed or not, ended by `;` or
 *   a line break, optionally `<Row>` or `.bind(...)`, and alias chains).
 *   The assigned writer may be the right operand of `??`, `||` or `&&`,
 *   the last `?:` branch or awaited (`alias = x ?? await utils.f`), after
 *   operands made of names and `!`. A spread at or before the data
 *   argument, or bound by `.bind`, makes every argument from it count;
 * - in a file that loads `exceljs` (or an `exceljs/...` subpath): `addRow` /
 *   `addRows` (first argument), `insertRow` / `insertRows` (second),
 *   `spliceRows` (third onward) and `.value` / `.values` assignments (`=`,
 *   `+=`, `??=`, `||=`, `&&=`, also through `['value']`) up to the `;`, `,`
 *   or line break that ends the assigned expression;
 * - every `table_to_sheet` / `table_to_book` / `sheet_add_dom` call: they
 *   read a DOM table, whose text the helper cannot escape first;
 * - a `.bind(...)` that does not bind the data and is not assigned to an
 *   alias, since its later calls are not traced;
 * - any other reference to a writer or alias, which hands the writer on
 *   untraced: the first branch of a `?:` value choice, a `||` choice outside
 *   an alias definition, a
 *   parenthesised or `(0, f)` writer, a callback, a `Reflect.apply`
 *   argument, bracket access without a call or a member assignment
 *   (`obj.f = utils.f`). Calls, alias definitions,
 *   destructuring and import entries, object keys, `let f;` declarations,
 *   truthiness checks and `typeof` / equality operands are not reported,
 *   nor are names inside strings, JSX text or comments.
 *
 * A write passes when its data mentions an escaped name (a helper import or
 * a binding the caller's fixpoint marks as escaped), or when it is an inline
 * literal: no identifier besides `literalWords`, unquoted object keys and
 * type-only casts. Mentioning an escaped name counts for the whole argument,
 * so `[...safe, ...raw]` passes. A name counted as escaped may be reassigned
 * or shadowed later; the scan does not track scopes. Not traced: computed
 * member names (`utils[name]`), chained assignments (`a = b = utils.f`),
 * destructuring writes (`[cell.value] = [raw]`, `({ v: cell.value } = row)`),
 * exceljs cell writes outside a `.value(s)` assignment, and worksheets or
 * writers passed in from other modules.
 *
 * Unicode and `\x` escapes that spell a word character are decoded first,
 * so `utils.\u0061oa_to_sheet` is `utils.aoa_to_sheet`. A Unicode escape
 * for `$` is decoded unless followed by `{`, preserving template text.
 * A writer after `!`
 * (`const missing = !utils.f`) is a boolean, not an alias. `.ts` files hold
 * no JSX, so a prefix cast there (`const w = <Writer>utils.f`) keeps the code
 * after it visible. The code view still misreads some text as a literal or
 * comment, and a writer passed on without a call in that text is not
 * reported; calls there are still checked. The known cases:
 *
 * - a comment opener after a space in JSX text kept as code (text holding
 *   `;`, `=` or parentheses): `<p>Use (a) /* b</p>` hides up to the next
 *   `*\/`;
 * - a lone backtick in such JSX text, which opens a template;
 * - a regex holding a quote right after `)`: `if (ok) /'/.test(s)` reads as
 *   a division, and the quote hides the rest of the line;
 * - a prefix cast in a `.tsx` or `.js` file, where it is not valid syntax.
 */
const {
  callArguments,
  closingIndex,
  escapeRegExp,
  lineOf,
  literalEnd,
  stripLiterals,
} = require('./scan.js');
const { codeView } = require('./code-view.js');
const { literalWords } = require('./literal-words.js');
const {
  DATA_WRITERS,
  DOM_WRITERS,
  EXCELJS_IMPORT,
  NAME,
  RENAMED,
  STATEMENT_END,
  WRITER_NAMES,
  afterTypeArgs,
  callTail,
  isInspected,
  isKeyOrShorthand,
  sheetForms,
  writerRefs,
} = require('./writer-refs.js');
const { operandTarget } = require('./value-operands.js');

/** TypeScript type arguments in a cast, balanced up to three deep. */
const TYPE_ARGS = String.raw`<(?:[^<>;(){}]|<(?:[^<>;(){}]|<[^<>;(){}]*>)*>)*?>`;
/**
 * `const alias =` (optionally typed, also with a function type) or a bare
 * `alias =` assignment, up to its `=`.
 */
const ASSIGNED = new RegExp(
  String.raw`(?:\b(?:const|let|var)\s+(${NAME})\s*(?::(?:=>|[^=;])+)?|(?<![\w$.])(${NAME}))\s*=`,
  'dg'
);
const BIND = /^\s*\??\.\s*bind\s*\(/;
/**
 * What may follow an alias target: the statement end, or `!`, type
 * arguments or `.bind(` before it. Ruling out the rest lets a `?:` skip its
 * first branch and reach the last.
 */
const TARGET_TAIL = String.raw`(?=\s*;|[ \t]*(?:[\r\n<!]|\??\.\s*bind\b|$))`;
/** A name, skipping property names after a single `.` but not `...`. */
const reference = (name) =>
  new RegExp(
    `(?<![\\w$])(?<!(?<!\\.\\.)\\.)${escapeRegExp(name)}(?![\\w$])`,
    'g'
  );

/** exceljs row writer -> index of its first data argument; later ones count. */
const EXCELJS_WRITERS = new Map([
  ['addRow', [0, 1]],
  ['addRows', [0, 1]],
  ['insertRow', [1, 2]],
  ['insertRows', [1, 2]],
  ['spliceRows', [2, Infinity]],
]);
const EXCELJS_REF = new RegExp(
  String.raw`\.(${[...EXCELJS_WRITERS.keys()].join('|')})(?![\w$])`,
  'g'
);
const EXCELJS_ASSIGNMENT =
  /(?:\.values?|\[\s*(['"`])values?\1\s*\])\s*(?:\+=|\?\?=|\|\|=|&&=|=(?![=>]))/g;
/** Text that keeps an expression going onto the next line. */
const CONTINUED_BEFORE =
  /(?:[=+\-*/%&|^?:,.<>!~([{]|\b(?:in|of|instanceof|typeof|new|await|as|satisfies))$/;
const CONTINUED_AFTER =
  /^(?:[.?:+\-*/%&|^=<>,]|(?:in|instanceof|as|satisfies)\b)/;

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

/**
 * An inline literal: no identifier outside literals, keys and casts besides
 * `words` (see `literalWords`).
 */
function isInlineLiteral(text, words) {
  const code = stripLiterals(text).replace(TYPE_CAST, (cast) =>
    ' '.repeat(cast.length)
  );
  for (const match of code.matchAll(IDENTIFIER)) {
    if (words.has(match[0])) continue;
    const end = match.index + match[0].length;
    if (/[{,]/.test(adjacent(code, match.index - 1, -1))) {
      if (adjacent(code, end, 1) === ':') continue;
    }
    return false;
  }
  return true;
}

/** Index of the first of `args`, up to `last`, that is a spread, or -1. */
const spreadIndex = (args, last) =>
  args.findIndex((arg, i) => i <= last && arg.trimStart().startsWith('...'));

/**
 * Each `alias = value` assignment whose value operands (see
 * `operandTarget`), and member chain when `members` is set, reach one of the
 * `targets` names followed by a `TARGET_TAIL`: `{ alias, aliasAt, targetAt,
 * targetEnd }`, taking the first such target of each assignment. Like a
 * global regex match, the search resumes after a found target, or one
 * character after an assignment without one.
 */
function* assignments(code, targets, members) {
  const target = new RegExp(`(?:${targets})(?![\\w$])${TARGET_TAIL}`, 'y');
  const assigned = new RegExp(ASSIGNED);
  let match;
  while ((match = assigned.exec(code))) {
    const found = operandTarget(code, assigned.lastIndex, target, { members });
    if (!found) {
      assigned.lastIndex = match.index + 1;
      continue;
    }
    assigned.lastIndex = found[1];
    yield {
      alias: match[1] ?? match[2],
      aliasAt: match.indices[match[1] ? 1 : 2][0],
      targetAt: found[0],
      targetEnd: found[1],
    };
  }
}

/**
 * Local names bound to a SheetJS writer, mapped to `{ writer, offset, spread }`
 * where `offset` counts arguments pre-bound with `.bind` and `spread` marks a
 * bound spread, after which argument positions are unknown. Also returns the
 * indices of references bound into those aliases (`boundAt`) and of the
 * writer and alias names an alias definition explains (`explained`).
 */
function writerAliases(code) {
  const aliases = new Map();
  const boundAt = new Set();
  const explained = new Set();
  for (const match of code.matchAll(RENAMED)) {
    const alias = match[2] ?? match[3];
    explained.add(match.index).add(match.indices[match[2] ? 2 : 3][0]);
    aliases.set(alias, { writer: match[1], offset: 0, spread: false });
  }
  const scan = (targets, members, resolve) => {
    let grew = false;
    for (const { alias, aliasAt, targetAt, targetEnd } of assignments(
      code,
      targets,
      members
    )) {
      const target = resolve(code.slice(targetAt, targetEnd));
      let end = afterTypeArgs(code, targetEnd);
      if (!target || end === -1) continue;
      let { offset, spread } = target;
      const bind = BIND.exec(code.slice(end));
      if (bind) {
        const paren = end + bind[0].length - 1;
        const bound = callArguments(code, paren).slice(1);
        offset += bound.length;
        spread ||= spreadIndex(bound, Infinity) !== -1;
        end = closingIndex(code, paren) + 1;
      }
      if (!STATEMENT_END.test(code.slice(end))) continue;
      const known = aliases.get(alias);
      if (DATA_WRITERS.has(alias) || DOM_WRITERS.includes(alias) || known) {
        const same = known
          ? known.writer === target.writer &&
            known.offset === offset &&
            known.spread === spread
          : alias === target.writer && offset === 0 && !spread;
        if (same) explained.add(aliasAt).add(targetAt);
        continue;
      }
      if (bind) boundAt.add(targetAt);
      explained.add(aliasAt).add(targetAt);
      aliases.set(alias, { writer: target.writer, offset, spread });
      grew = true;
    }
    return grew;
  };
  scan(WRITER_NAMES, true, (writer) => ({
    writer,
    offset: 0,
    spread: false,
  }));
  while (aliases.size > 0) {
    const names = [...aliases.keys()].map(escapeRegExp).join('|');
    if (!scan(names, false, (name) => aliases.get(name))) break;
  }
  return { aliases, boundAt, explained };
}

/** A `let` / `var` declaration without an initializer: `let write;`. */
function isDeclaredOnly(code, index, end) {
  if (!/\b(?:let|var)\s+$/.test(code.slice(Math.max(0, index - 20), index))) {
    return false;
  }
  return /^[ \t]*(?:[;,]|\r?\n|$)/.test(code.slice(end));
}

/**
 * End of the expression assigned from `start`: a `;` or `,` at depth 0, the
 * bracket closing an enclosing one, or a line break that does not continue
 * the expression.
 */
function assignmentEnd(code, start) {
  let depth = 0;
  for (let i = start; i < code.length; i += 1) {
    const skip = literalEnd(code, i);
    if (skip !== -1) {
      i = skip - 1;
      continue;
    }
    const c = code[i];
    if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) {
      depth -= 1;
      if (depth < 0) return i;
    } else if ((c === ';' || c === ',') && depth === 0) return i;
    else if (c === '\n' && depth === 0) {
      const before = code.slice(start, i).trimEnd();
      const after = code.slice(i + 1, i + 200).trimStart();
      if (before && !CONTINUED_BEFORE.test(before)) {
        if (!CONTINUED_AFTER.test(after)) return i;
      }
    }
  }
  return code.length;
}

/**
 * `['sheet', line]` for each write whose data is neither escaped nor an
 * inline literal, and `['sheet', line, 'dom']` for every DOM table writer
 * call. A writer or alias reference that is not a call, an alias
 * definition, a destructuring or import entry, an object key, or a `typeof`
 * or equality operand is reported too: it hands the writer on untraced.
 *
 * @param {string} code comment-free source
 * @param {(text: string) => boolean} isEscaped whether text mentions an
 *   escaped name
 * @param {string} [source] the original source. A JSX text or a regex
 *   literal can read as a comment opener (`<p>apps/*</p>`), so what `code`
 *   blanked is checked in `source` too: writer, alias and exceljs calls and
 *   exceljs value writes are checked there, other writer forms are reported,
 *   other references count unless the `codeView` of `source` blanks them,
 *   and a global bound in either text is not a literal word.
 * @param {{ jsx?: boolean }} [options] `jsx`: whether the file can hold
 *   JSX, for its `codeView`.
 */
function sheetWriterSignals(
  code,
  isEscaped,
  source = code,
  { jsx = true } = {}
) {
  const signals = [];
  const literal = literalWords(source);
  const words = new Set([...literalWords(code)].filter((w) => literal.has(w)));
  const view = codeView(source, { jsx });
  const { aliases, boundAt, explained } = writerAliases(code);
  const hidden = (at) => code[at] !== source[at];
  const visible = (at) => view[at] === source[at];
  const report = (index, kind) => {
    signals.push(['sheet', lineOf(code, index), ...(kind ? [kind] : [])]);
  };
  const checkData = (data, index) => {
    if (!isEscaped(data) && !isInlineLiteral(data, words)) report(index);
  };
  const checkCall = (
    index,
    { method, open },
    writer,
    alias = {},
    text = code
  ) => {
    if (DOM_WRITERS.includes(writer)) return report(index, 'dom');
    const { offset = 0, spread = false } = alias;
    const args = callArguments(text, open);
    const shift = method ? 1 : 0;
    if (method === 'apply' || spread) {
      const spreadAt = spreadIndex(args, shift);
      return checkData(
        args.slice(spreadAt === -1 ? shift : spreadAt).join(','),
        index
      );
    }
    const [from, to] = (
      EXCELJS_WRITERS.get(writer) ?? [
        DATA_WRITERS.get(writer),
        DATA_WRITERS.get(writer) + 1,
      ]
    ).map((position) => Math.max(0, position - offset));
    if (to === 0) return;
    const spreadAt = spreadIndex(args, from + shift);
    if (spreadAt !== -1)
      return checkData(args.slice(spreadAt).join(','), index);
    const passed = args.slice(shift);
    if (method === 'bind' && passed.length <= from) {
      if (!boundAt.has(index)) report(index);
      return;
    }
    checkData(passed.slice(from, to).join(','), index);
  };
  const isExplained = (text, at, index, end) =>
    isDeclaredOnly(text, index, end) ||
    isInspected(text, index, end) ||
    isKeyOrShorthand(text, at, end);
  const writerKind = (writer) =>
    DOM_WRITERS.includes(writer) ? 'dom' : undefined;

  for (const ref of writerRefs(code)) {
    if (ref.call) checkCall(ref.at, ref.call, ref.writer);
    else if (!ref.bracket && !visible(ref.at)) continue;
    else if (!explained.has(ref.at)) {
      if (!isExplained(code, ref.at, ref.index, ref.end)) {
        report(ref.at, writerKind(ref.writer));
      }
    }
  }
  for (const [name, alias] of aliases) {
    for (const match of code.matchAll(reference(name))) {
      const end = match.index + name.length;
      const call = callTail(code, end);
      if (call) checkCall(match.index, call, alias.writer, alias);
      else if (!visible(match.index) || explained.has(match.index)) continue;
      else if (!isExplained(code, match.index, match.index, end)) {
        report(match.index);
      }
    }
  }
  if (source !== code) {
    const forms = new Set(sheetForms(source));
    for (const ref of writerRefs(source)) {
      if (!hidden(ref.at)) continue;
      if (ref.call) checkCall(ref.at, ref.call, ref.writer, {}, source);
      else if (forms.has(ref.at)) report(ref.at, writerKind(ref.writer));
      else if (!visible(ref.at)) continue;
      else if (!isExplained(view, ref.at, ref.index, ref.end)) {
        report(ref.at, writerKind(ref.writer));
      }
    }
    for (const [name, alias] of aliases) {
      for (const match of source.matchAll(reference(name))) {
        if (!hidden(match.index)) continue;
        const end = match.index + name.length;
        const call = callTail(source, end);
        if (call) checkCall(match.index, call, alias.writer, alias, source);
        else if (!visible(match.index)) continue;
        else if (!isExplained(view, match.index, match.index, end)) {
          report(match.index);
        }
      }
    }
  }
  if (EXCELJS_IMPORT.test(source)) {
    for (const match of source.matchAll(EXCELJS_REF)) {
      const text = hidden(match.index) ? source : code;
      const call = callTail(text, match.index + match[0].length);
      if (call) checkCall(match.index, call, match[1], {}, text);
    }
    for (const match of source.matchAll(EXCELJS_ASSIGNMENT)) {
      const text = hidden(match.index) ? source : code;
      const start = match.index + match[0].length;
      checkData(text.slice(start, assignmentEnd(text, start)), match.index);
    }
  }
  return signals.sort((a, b) => a[1] - b[1]);
}

module.exports = { sheetWriterSignals };
