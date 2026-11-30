/**
 * Words an inline literal may hold, for
 * scripts/check-csv-export-safety/sheet-writers.js. `true`, `false` and
 * `null` are keywords. `undefined`, `NaN` and `Infinity` are global values a
 * file can shadow (`function f(NaN) { utils.aoa_to_sheet(NaN) }`), so each
 * counts only while the file never binds that name: no declaration, import,
 * parameter, catch clause, destructuring entry or assignment. The scan is
 * file-wide and errs towards finding a binding, such as a default value
 * inside a parameter list.
 */
const {
  clauseEntries,
  closingIndex,
  imports,
  stripLiterals,
} = require('./scan.js');

const KEYWORDS = ['true', 'false', 'null'];
const GLOBALS = ['undefined', 'NaN', 'Infinity'];
const DECLARED = /\b(?:const|let|var|function|class|enum|namespace)\s*\*?\s*$/;
/** Keywords whose `(` opens an expression or a head, not parameters. */
const NOT_PARAMETERS =
  /\b(?:if|while|for|switch|with|return|typeof|await|yield|in|of|new|delete|void|case)\s*$/;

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

/** Whether the bracket at `open` holds bindings: parameters or a pattern. */
function isBindingList(code, open) {
  const before = code.slice(Math.max(0, open - 40), open);
  const after = code.slice(nextToken(code, closingIndex(code, open) + 1));
  if (code[open] === '(') {
    if (/\bcatch\s*$/.test(before)) return true;
    if (NOT_PARAMETERS.test(before)) return false;
    return /^(?:=>|\{|:)/.test(after);
  }
  return /\b(?:const|let|var)\s*$/.test(before) || /^=(?![=>])/.test(after);
}

/** Whether the occurrence of a name at `at`..`end` binds it. */
function bindsAt(code, at, end, stack) {
  const before = code.slice(Math.max(0, at - 40), at);
  if (/(?<!\.)\.\s*$/.test(before) && !/\.\.\.\s*$/.test(before)) return false;
  if (DECLARED.test(before)) return true;
  if (/^(?:=>|=(?![=>]))/.test(code.slice(nextToken(code, end)))) return true;
  const enclosing = stack.findLast((open) => isBindingList(code, open));
  if (enclosing === undefined) return false;
  const previous = previousChar(code, at);
  if ('([{,.'.includes(previous)) return true;
  return previous === ':' && code[stack.at(-1)] === '{';
}

/**
 * Words that count as literals in comment-free `code`: the keywords plus
 * each global value name the file never binds.
 */
function literalWords(code) {
  const bound = new Set();
  for (const { clause } of imports(code)) {
    for (const [, local] of clauseEntries(clause)) {
      if (GLOBALS.includes(local)) bound.add(local);
    }
  }
  const plain = stripLiterals(code);
  const stack = [];
  for (let i = 0; i < plain.length; i += 1) {
    const c = plain[i];
    if ('([{'.includes(c)) stack.push(i);
    else if (')]}'.includes(c)) stack.pop();
    else if (/[A-Za-z_$]/.test(c) && !/[\w$]/.test(plain[i - 1] ?? '')) {
      const word = /^[\w$]+/.exec(plain.slice(i, i + 64))[0];
      const end = i + word.length;
      if (GLOBALS.includes(word) && !bound.has(word)) {
        if (bindsAt(plain, i, end, stack)) bound.add(word);
      }
      i = end - 1;
    }
  }
  return new Set([...KEYWORDS, ...GLOBALS.filter((name) => !bound.has(name))]);
}

module.exports = { literalWords };
