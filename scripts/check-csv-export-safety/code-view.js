/**
 * Single-pass lexing for scripts/check-csv-export-safety: every bracket pair
 * of a file at once, and a view of the source in which only code stays
 * visible. Both walk template literals and their `${...}` substitutions on an
 * explicit stack, so the cost is linear in the file size and independent of
 * nesting depth.
 */
const { commentEnd, literalEnd } = require('./scan.js');

const CODE = 0;
const HIDDEN = 1;

/**
 * Bracket pairs and per-character kinds of `code`. `pairs[open]` is the
 * index of the bracket closing the one at `open` (as `closingIndex` finds
 * it), `code.length` when it never closes, and -1 when `open` is not a code
 * bracket (inside a literal or comment). `kinds[i]` is HIDDEN inside string,
 * template-text and regex literals and inside comments `isComment` accepts;
 * a rejected comment opener is read as code.
 *
 * @param {string} code
 * @param {(code: string, index: number) => boolean} [isComment]
 */
function lex(code, isComment = () => true) {
  const kinds = new Uint8Array(code.length);
  const pairs = new Int32Array(code.length).fill(-1);
  const opens = [];
  // -1: template text; k >= 0: substitution whose `{` is opens[k].
  const modes = [];
  for (let i = 0; i < code.length; i += 1) {
    const top = modes.at(-1);
    const c = code[i];
    if (top === -1) {
      kinds[i] = HIDDEN;
      if (c === '\\') {
        if (i + 1 < code.length) kinds[i + 1] = HIDDEN;
        i += 1;
      } else if (c === '`') modes.pop();
      else if (code.startsWith('${', i)) {
        pairs[i + 1] = code.length;
        opens.push(i + 1);
        modes.push(opens.length - 1);
        i += 1;
      }
      continue;
    }
    if (c === '`') {
      kinds[i] = HIDDEN;
      modes.push(-1);
      continue;
    }
    const literal = literalEnd(code, i);
    if (literal !== -1) {
      kinds.fill(HIDDEN, i, literal);
      i = literal - 1;
      continue;
    }
    const comment = commentEnd(code, i);
    if (comment !== -1 && isComment(code, i)) {
      kinds.fill(HIDDEN, i, comment);
      i = comment - 1;
      continue;
    }
    if ('([{'.includes(c)) {
      pairs[i] = code.length;
      opens.push(i);
    } else if (')]}'.includes(c) && opens.length > 0) {
      if (top === opens.length - 1) modes.pop();
      pairs[opens.pop()] = i;
    }
  }
  return { kinds, pairs };
}

/** Characters before a comment opener that a real comment follows. */
const COMMENT_BEFORE = /[\s;,(){}=]/;

/**
 * Whether the comment opener at `index` starts a real comment. Text such as
 * `<p>apps/*</p>`, `http://` or `/\/*\/` puts a word character, `:` or `\`
 * right before the opener; such openers are read as code so they cannot hide
 * what follows.
 */
function isRealComment(code, index) {
  return index === 0 || COMMENT_BEFORE.test(code[index - 1]);
}

/**
 * A JSX tag: `<name attrs>`, `</name>`, `<name />` and fragments. Attribute
 * values may be quoted or one level of nested braces.
 */
const JSX_TAG =
  /<\/?(?:[A-Za-z][\w.:-]*(?:\s(?:[^<>{}'"]|'[^'\n]*'|"[^"\n]*"|\{(?:[^{}]|\{[^{}]*\})*\})*)?\/?)?>/y;
/** Characters an opening tag follows in JSX: an expression position. */
const JSX_BEFORE = /(?:^|[(,=?:&|{}>[;]|\breturn|\byield|\bdefault)\s*$/;
/** Characters that make text after a tag read as code rather than JSX text. */
const NOT_TEXT = /[;=()]/;

const blank = (text) => text.replace(/[^\n]/g, ' ');

/**
 * `source` with JSX text (between a tag and the next `<` or `{`) blanked.
 * Text holding `;`, `=` or parentheses is kept, since a type argument list
 * or prefix cast can look like a tag and the code after it must stay
 * visible.
 */
function maskJsxText(source) {
  let out = '';
  let from = 0;
  for (let i = source.indexOf('<'); i !== -1; i = source.indexOf('<', i + 1)) {
    const closing = source[i + 1] === '/';
    const before = source.slice(Math.max(0, i - 12), i);
    if (closing ? /['"`]$/.test(before) : !JSX_BEFORE.test(before)) continue;
    JSX_TAG.lastIndex = i;
    const tag = JSX_TAG.exec(source);
    if (!tag) continue;
    const textStart = i + tag[0].length;
    let textEnd = textStart;
    while (textEnd < source.length && !'<{'.includes(source[textEnd])) {
      textEnd += 1;
    }
    const text = source.slice(textStart, textEnd);
    if (textEnd === source.length || NOT_TEXT.test(text)) continue;
    out += source.slice(from, textStart) + blank(text);
    from = textEnd;
    i = textEnd - 1;
  }
  return out + source.slice(from);
}

/**
 * `source` with only code visible: JSX text, string, template-text and
 * regex literal contents and real comments are blanked, keeping offsets and
 * line breaks. Template substitutions stay visible. With `jsx` false (a
 * `.ts` file, which cannot hold JSX) nothing is read as JSX text, so a
 * prefix cast such as `<Writer>utils.f` keeps the code after it visible.
 */
function codeView(source, { jsx = true } = {}) {
  const text = jsx ? maskJsxText(source) : source;
  const { kinds } = lex(text, isRealComment);
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    out += kinds[i] === CODE || text[i] === '\n' ? text[i] : ' ';
  }
  return out;
}

module.exports = { codeView, isRealComment, lex, maskJsxText };
