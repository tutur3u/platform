/**
 * Words an inline literal may hold, for
 * scripts/check-csv-export-safety/sheet-writers.js. `true`, `false` and
 * `null` are keywords. `undefined`, `NaN` and `Infinity` are global values a
 * file can shadow (`function f(NaN) { utils.aoa_to_sheet(NaN) }`), so each
 * counts only while the file never binds that name: no declaration, import,
 * parameter, catch clause, destructuring entry or assignment. The scan is
 * file-wide and errs towards finding a binding, such as a default value
 * inside a parameter list. Unicode identifier escapes are decoded first.
 */
const {
  clauseEntries,
  closingIndex,
  imports,
  scanCounts,
  stripLiterals,
} = require('./scan.js');
const { lex } = require('./code-view.js');

const KEYWORDS = ['true', 'false', 'null'];
const GLOBALS = ['undefined', 'NaN', 'Infinity'];
const DECLARED = /\b(?:const|let|var|function|class|enum|namespace)\s*\*?\s*$/;
/** Keywords whose `(` opens an expression or a head, not parameters. */
const NOT_PARAMETERS =
  /\b(?:if|while|for|switch|with|return|typeof|await|yield|in|of|new|delete|void|case)\s*$/;
const PARAMETERS_AFTER = /=>|\{|:/y;
const PATTERN_AFTER = /=(?![=>])/y;
const BINDS_AFTER = /=>|=(?![=>])/y;
/** `\u0061` / `\u{61}` identifier escapes. */
const IDENTIFIER_ESCAPE = /\\u(?:([\da-fA-F]{4})|\{([\da-fA-F]{1,6})\})/g;

/** Whether the sticky `pattern` matches `code` at `index`. */
function matchesAt(pattern, code, index) {
  pattern.lastIndex = index;
  return pattern.test(code);
}

/** Index of the first non-whitespace character at or after `i`. */
function nextToken(code, i) {
  let j = i;
  while (/\s/.test(code[j] ?? '')) j += 1;
  return j;
}

/** The last non-whitespace character before `i`. */
function previousChar(code, i) {
  let j = i - 1;
  while (/\s/.test(code[j] ?? '')) j -= 1;
  return code[j] ?? '';
}

/**
 * `code` with identifier escapes that spell a word character decoded, so
 * `function f(N\u0061N)` binds `NaN`. Offsets shift; callers only read
 * names from the result.
 */
function decodeIdentifierEscapes(code) {
  return code.replace(IDENTIFIER_ESCAPE, (escape, short, long) => {
    const point = Number.parseInt(short ?? long, 16);
    if (point > 0x10ffff) return escape;
    const char = String.fromCodePoint(point);
    return /^[\w$]$/.test(char) ? char : escape;
  });
}

/**
 * Whether the bracket at `open` holds bindings: parameters or a pattern.
 * `close` is the index of its closing bracket.
 */
function isBindingList(code, open, close) {
  const before = code.slice(Math.max(0, open - 40), open);
  const after = nextToken(code, close + 1);
  if (code[open] === '(') {
    if (/\bcatch\s*$/.test(before)) return true;
    if (NOT_PARAMETERS.test(before)) return false;
    return matchesAt(PARAMETERS_AFTER, code, after);
  }
  return (
    /\b(?:const|let|var)\s*$/.test(before) ||
    matchesAt(PATTERN_AFTER, code, after)
  );
}

/**
 * Whether the occurrence of a name at `at`..`end` binds it. `enclosing`
 * returns the innermost open bracket holding bindings, or -1.
 */
function bindsAt(code, at, end, enclosing, innermost) {
  const before = code.slice(Math.max(0, at - 40), at);
  if (/(?<!\.)\.\s*$/.test(before) && !/\.\.\.\s*$/.test(before)) return false;
  if (DECLARED.test(before)) return true;
  if (matchesAt(BINDS_AFTER, code, nextToken(code, end))) return true;
  if (enclosing() === -1) return false;
  const previous = previousChar(code, at);
  if ('([{,.'.includes(previous)) return true;
  return previous === ':' && code[innermost] === '{';
}

/**
 * Words that count as literals in comment-free `code`: the keywords plus
 * each global value name the file never binds. Every bracket pair comes
 * from one linear `lex` pass, and the innermost enclosing binding list is
 * kept per nesting depth, so the scan stays linear in the file size.
 */
function literalWords(source) {
  const code = decodeIdentifierEscapes(source);
  const bound = new Set();
  for (const { clause } of imports(code)) {
    for (const [, local] of clauseEntries(clause)) {
      if (GLOBALS.includes(local)) bound.add(local);
    }
  }
  const plain = stripLiterals(code);
  const { pairs } = lex(plain);
  const fallback = new Map();
  const closeOf = (open) => {
    if (pairs[open] !== -1) return pairs[open];
    if (!fallback.has(open)) fallback.set(open, closingIndex(plain, open));
    return fallback.get(open);
  };
  const stack = [];
  // nearest[d]: innermost binding list among stack[0..d], or -1; valid
  // below `known`.
  const nearest = [];
  let known = 0;
  const enclosing = () => {
    for (; known < stack.length; known += 1) {
      const open = stack[known];
      const outer = known === 0 ? -1 : nearest[known - 1];
      scanCounts.bindingLists += 1;
      nearest[known] = isBindingList(plain, open, closeOf(open)) ? open : outer;
    }
    return stack.length === 0 ? -1 : nearest[stack.length - 1];
  };
  for (let i = 0; i < plain.length; i += 1) {
    const c = plain[i];
    if ('([{'.includes(c)) stack.push(i);
    else if (')]}'.includes(c)) {
      stack.pop();
      known = Math.min(known, stack.length);
    } else if (/[A-Za-z_$]/.test(c) && !/[\w$]/.test(plain[i - 1] ?? '')) {
      const word = /^[\w$]+/.exec(plain.slice(i, i + 64))[0];
      const end = i + word.length;
      if (GLOBALS.includes(word) && !bound.has(word)) {
        if (bindsAt(plain, i, end, enclosing, stack.at(-1))) bound.add(word);
      }
      i = end - 1;
    }
  }
  return new Set([...KEYWORDS, ...GLOBALS.filter((name) => !bound.has(name))]);
}

module.exports = { literalWords };
