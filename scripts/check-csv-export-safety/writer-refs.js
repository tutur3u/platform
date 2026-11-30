/**
 * SheetJS writer references for scripts/check-csv-export-safety.js: each bare
 * or bracket-quoted writer name, the call that follows it, and the forms that
 * mark a file as writing sheets. Type arguments are read by a balanced scan
 * that skips strings and comments, so `f<{ a: () => B }>(x)` and
 * `f<'>'>(x)` resolve to their call. Each scan records the result of every
 * `<` it passes, so the scans of a file stay linear in its size.
 */
const {
  closingIndex,
  commentEnd,
  literalEnd,
  scanCounts,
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

const WRITER_REF = new RegExp(
  String.raw`\[\s*(['"\x60])(?<quoted>${WRITER_NAMES})\1\s*\]|(?<![\w$])(?<name>${WRITER_NAMES})(?![\w$])`,
  'dg'
);
/** `{ writer: alias }` destructuring and `import { writer as alias }`. */
const RENAMED = new RegExp(
  String.raw`(?<![\w$])(${WRITER_NAMES})(?:\s*:\s*(${NAME})\s*[,}=]|\s+as\s+(${NAME})\s*[,}])`,
  'dg'
);
const EXCELJS_IMPORT = /['"]exceljs(?:\/[^'"]*)?['"]/;
const STATEMENT_END = /^(?:\s*;|[ \t]*(?:\r?\n|$))/;
const METHOD_AT = /\??\.\s*(call|apply|bind)(?![\w$])/y;
/** Member access before a writer name: `XLSX.utils.`, `utils?.`, `utils!.`. */
const MEMBERS = String.raw`(?:[\w$]+!?\s*\??\.\s*)*`;
/** A member chain (`XLSX.utils.`, `utils?.`) ending where a reference starts. */
const CHAIN = String.raw`${MEMBERS}(?:[\w$]+!?\s*(?:\?\.)?\s*)?$`;
/**
 * Operands an assigned value passes through to reach a writer: the right
 * operand of `??`, `||` or `&&`, a `?:` branch, or an `await`, after
 * operands made of names, member chains and `!`. The writer itself never
 * follows a `!`, so `!utils.f` stays a boolean while `!!w ? w : utils.f`
 * can hold the writer.
 */
const VALUE_OPERANDS = String.raw`(?:(?:[\w$.! \t]|\?\.)*?(?:\?\?|\|\||&&|[?:])\s*)*?(?:\bawait\s+)?`;
/** `= utils.` right before a writer name: the writer itself is assigned. */
const ASSIGNED_BEFORE = new RegExp(
  String.raw`=\s*${VALUE_OPERANDS}${MEMBERS}$`
);
const TYPEOF_BEFORE = new RegExp(String.raw`\btypeof\s+${CHAIN}`);
const COMPARED_BEFORE = new RegExp(String.raw`[=!]==?\s*${CHAIN}`);
const COMPARED_AFTER = /^!?\s*[=!]==?/;
/** `!utils.f`: a boolean of the writer, not the writer itself. */
const NEGATED_BEFORE = new RegExp(String.raw`!\s*${CHAIN}`);
/** `f && ...` / `f ? a : b`: a left `&&` operand or `?:` condition. */
const CONDITION_AFTER = /^(?:&&|\?(?![.?]))/;
/** An `if (` / `while (` head holding only names, `!`, `&&` and `||`. */
const BOOLEAN_HEAD = /\b(?:if|while)\s*\(\s*[\w$.?!\s&|]*$/;
const BOOLEAN_TAIL = /^(?:\)|&&|\|\|)/;
const OPENER = { ')': '(', ']': '[', '}': '{', '>': '<' };

/** First index from `i` that is neither whitespace nor a comment. */
function skipGap(code, i) {
  let j = i;
  for (;;) {
    while (/\s/.test(code[j] ?? '')) j += 1;
    const end = commentEnd(code, j);
    if (end === -1) return j;
    j = end;
  }
}

/** Per source text: `<` index -> `typeArgsEnd` result. */
const typeArgEnds = new Map();
const TYPE_ARG_TEXTS = 8;

/** Forgets every cached `typeArgsEnd` result, so the next scans start cold. */
function resetTypeArgEnds() {
  typeArgEnds.clear();
}

/**
 * Index after the `>` closing the type arguments opened at `open`, or -1.
 * Nested `<>`, `()`, `[]` and `{}` must balance; strings and comments are
 * skipped, `=>` does not close, and a `;` while a `<` is innermost stops
 * the scan. Results are cached per text.
 */
function typeArgsEnd(code, open) {
  let ends = typeArgEnds.get(code);
  if (!ends) {
    if (typeArgEnds.size >= TYPE_ARG_TEXTS) typeArgEnds.clear();
    ends = new Map();
    typeArgEnds.set(code, ends);
  }
  if (!ends.has(open)) resolveTypeArgs(code, open, ends);
  return ends.get(open);
}

/**
 * Scans from the `<` at `open` until it resolves, recording in `ends` the
 * result for it and for every `<` the scan passes: a scan from a later `<`
 * walks the same characters, and a mismatch, a `;` under a `<` or the end of
 * the text fails every `<` still open. A `<` resolved earlier is skipped
 * whole, or fails the scan with it.
 */
function resolveTypeArgs(code, open, ends) {
  const stack = [];
  const fail = () => {
    for (const at of stack) if (code[at] === '<') ends.set(at, -1);
  };
  for (let i = open; i < code.length; i += 1) {
    scanCounts.typeArgSteps += 1;
    const skip = Math.max(literalEnd(code, i), commentEnd(code, i));
    if (skip !== -1) {
      i = skip - 1;
      continue;
    }
    const c = code[i];
    if (c === '<' && i !== open && ends.has(i)) {
      const end = ends.get(i);
      if (end === -1) return fail();
      i = end - 1;
    } else if ('<([{'.includes(c)) stack.push(i);
    else if (c === '>' && code[i - 1] === '=') continue;
    else if (c in OPENER) {
      if (code[stack.at(-1)] !== OPENER[c]) return fail();
      const at = stack.pop();
      if (c === '>') ends.set(at, i + 1);
      if (stack.length === 0) return;
    } else if (c === ';' && code[stack.at(-1)] === '<') return fail();
  }
  fail();
}

/**
 * Index just after an optional `!`, type arguments and `!` following `end`
 * (`end` itself when there are none), or -1 when a `<` opens no balanced
 * type arguments.
 */
function afterTypeArgs(code, end) {
  let last = end;
  let i = skipGap(code, end);
  const bang = () => {
    if (code[i] !== '!' || code[i + 1] === '=') return;
    last = i + 1;
    i = skipGap(code, last);
  };
  bang();
  if (code[i] === '<') {
    const close = typeArgsEnd(code, i);
    if (close === -1) return -1;
    last = close;
    i = skipGap(code, close);
    bang();
  }
  return last;
}

/**
 * The call made on the reference ending at `end`: `{ method, open }` with an
 * optional `.call` / `.apply` / `.bind` method and the index of the call's
 * `(`. Reads `!`, `?.` and type arguments in between; undefined when the
 * reference is not called.
 */
function callTail(code, end) {
  let i = skipGap(code, end);
  if (code[i] === '!' && code[i + 1] !== '=') i = skipGap(code, i + 1);
  METHOD_AT.lastIndex = i;
  const method = METHOD_AT.exec(code);
  if (method) i = skipGap(code, i + method[0].length);
  if (code.startsWith('?.', i) && !/\d/.test(code[i + 2] ?? '')) {
    i = skipGap(code, i + 2);
  }
  const typed = afterTypeArgs(code, i);
  if (typed === -1) return undefined;
  i = skipGap(code, typed);
  if (code.startsWith('?.', i)) i = skipGap(code, i + 2);
  return code[i] === '(' ? { method: method?.[1], open: i } : undefined;
}

/**
 * Every writer reference: `{ index, at, end, writer, bracket, call }`, where
 * `index` starts the reference (the `[` of a bracket access), `at` is the
 * writer name and `call` is its `callTail`.
 */
function writerRefs(code) {
  return [...code.matchAll(WRITER_REF)].map((match) => {
    const bracket = match.groups.quoted !== undefined;
    const end = match.index + match[0].length;
    return {
      index: match.index,
      at: match.indices.groups[bracket ? 'quoted' : 'name'][0],
      end,
      writer: match.groups.quoted ?? match.groups.name,
      bracket,
      call: callTail(code, end),
    };
  });
}

/**
 * Whether the reference spanning `index`..`end` is only inspected: the
 * operand of `typeof`, `!` or an equality comparison, the left operand of
 * `&&`, a `?:` condition, or an operand of an `if` / `while` condition made
 * of names joined by `!`, `&&` and `||` (`if (utils.f)`). Each of these
 * reads the writer's truthiness or type without handing it on.
 */
function isInspected(code, index, end) {
  const before = code.slice(Math.max(0, index - 200), index);
  if (TYPEOF_BEFORE.test(before) || COMPARED_BEFORE.test(before)) return true;
  if (NEGATED_BEFORE.test(before)) return true;
  const after = code.slice(skipGap(code, end), end + 200);
  if (COMPARED_AFTER.test(after) || CONDITION_AFTER.test(after)) return true;
  return BOOLEAN_HEAD.test(before) && BOOLEAN_TAIL.test(after);
}

/**
 * Whether the name at `at`..`end` is an object key (`{ name: value }`) or a
 * shorthand entry of a destructuring pattern or import list
 * (`const { name } = x`, `import { name } from`).
 */
function isKeyOrShorthand(code, at, end) {
  const next = skipGap(code, end);
  const head = /[{,]\s*$/.exec(code.slice(Math.max(0, at - 200), at));
  if (!head) return false;
  if (code[next] === ':' && code[next + 1] !== ':') return true;
  if (!/^(?:[,}]|=(?![=>]))/.test(code.slice(next, next + 2))) return false;
  const window = code.slice(Math.max(0, at - 400), at);
  const brace = /\{[\s\w$,:]*$/.exec(window);
  if (!brace) return false;
  const close = closingIndex(code, at - window.length + brace.index);
  const after = code.slice(skipGap(code, close + 1), close + 200);
  return /^(?:=(?![=>])|from\b)/.test(after);
}

/** Writer-name indices of the forms that make a file write sheets. */
function sheetForms(source) {
  const found = [];
  for (const ref of writerRefs(source)) {
    if (ref.call || ref.bracket) {
      found.push(ref.at);
      continue;
    }
    const before = source.slice(Math.max(0, ref.index - 200), ref.index);
    if (!ASSIGNED_BEFORE.test(before)) continue;
    const end = afterTypeArgs(source, ref.end);
    if (end !== -1 && STATEMENT_END.test(source.slice(end))) found.push(ref.at);
  }
  for (const match of source.matchAll(RENAMED)) found.push(match.index);
  return [...new Set(found)].sort((a, b) => a - b);
}

/**
 * Index of the first sheet writer form or exceljs import in `source`, or of
 * any other writer reference in its code `view` (see `codeView`: strings,
 * JSX text and comments blanked) that is more than an `isInspected`
 * operand; -1 when there is none.
 */
function firstSheetForm(source, view) {
  const found = sheetForms(source);
  const exceljs = EXCELJS_IMPORT.exec(source)?.index;
  if (exceljs !== undefined) found.push(exceljs);
  const bare = writerRefs(view).find(
    (ref) => !isInspected(view, ref.index, ref.end)
  );
  if (bare) found.push(bare.at);
  return found.length === 0 ? -1 : Math.min(...found);
}

module.exports = {
  DATA_WRITERS,
  DOM_WRITERS,
  EXCELJS_IMPORT,
  MEMBERS,
  NAME,
  RENAMED,
  STATEMENT_END,
  VALUE_OPERANDS,
  WRITER_NAMES,
  afterTypeArgs,
  callTail,
  firstSheetForm,
  isInspected,
  isKeyOrShorthand,
  resetTypeArgEnds,
  sheetForms,
  skipGap,
  writerRefs,
};
