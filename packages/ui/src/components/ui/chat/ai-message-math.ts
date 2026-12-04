/**
 * Prepares model markdown for Streamdown's math plugin (remark-math), which
 * reads only `$` and `$$` delimiters. Models often answer with LaTeX `\( \)`
 * and `\[ \]` delimiters or put an ordered-list marker alone on its line, so
 * those are rewritten before parsing. Fenced and inline code stay untouched.
 */

// Fences first, then code spans of any backtick run length (CommonMark closes
// a span only with a run of the same length).
const CODE =
  /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const DISPLAY_MATH = /(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g;
// remark-math reads `$$x$$` sharing one line as inline math, so a formula
// alone on its line is reopened as a display block.
const DISPLAY_LINE = /^([ \t]*(?:>[ \t]?)*[ \t]*)\$\$([^\n$]+)\$\$[ \t]*$/gm;
const INLINE_MATH = /(?<!\\)\\\(((?:(?!\n\s*\n)[\s\S])+?)(?<!\\)\\\)/g;
// "2." alone on a line followed by the item text: CommonMark reads that as an
// empty item and a separate paragraph, so the marker renders on its own line.
const BARE_ORDERED_MARKER =
  /^([ \t]*\d{1,9}[.)])[ \t]*\n[ \t]*(?=\S)(?!\d{1,9}[.)](?:\s|$)|[-*+]\s)/gm;
// Escaped brackets such as `arr\[0\]` or a citation `\[1\]` are literal text;
// only a body with TeX syntax or delimiters on their own lines is math.
const TEX_MARKER = /[\\^_=]/;
const LINE_PREFIX = /^[ \t]*(?:>[ \t]?)*[ \t]*$/;
const QUOTE_PREFIX = /^[ \t]*(?:>[ \t]?)*/;

/** Indentation and blockquote markers before `offset`, if nothing else. */
function linePrefix(text: string, offset: number) {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const before = text.slice(lineStart, offset);
  return LINE_PREFIX.test(before) ? before : null;
}

/** Body lines carry the block's quote prefix; it is restored on output. */
function blockBody(tex: string, prefix: string) {
  const lines = tex.split('\n').map((line) => line.trim());
  const quoted = prefix.includes('>');
  return lines
    .map((line) => (quoted ? line.replace(QUOTE_PREFIX, '') : line).trim())
    .filter((line, index, all) => line || (index > 0 && index < all.length - 1))
    .join(`\n${prefix}`);
}

function displayBlock(prefix: string, tex: string) {
  return `$$\n${prefix}${blockBody(tex, prefix)}\n${prefix}$$`;
}

function normalizeProse(text: string) {
  return text
    .replace(DISPLAY_LINE, (match, prefix: string, body: string) => {
      const tex = body.trim();
      return tex ? `${prefix}${displayBlock(prefix, tex)}` : match;
    })
    .replace(
      DISPLAY_MATH,
      (match, body: string, offset: number, all: string) => {
        const tex = body.trim();
        if (!tex) return match;
        const prefix = linePrefix(all, offset);
        const ownLines =
          /^[ \t]*\n/.test(body) && /\n[ \t]*(?:>[ \t]?)*[ \t]*$/.test(body);
        if (!ownLines && !TEX_MARKER.test(tex)) return match;
        const after = all.slice(offset + match.length);
        // A block on its own line becomes display math; inside a sentence it
        // stays inline so the surrounding paragraph is not split.
        if (prefix !== null && /^[ \t]*(?:\n|$)/.test(after)) {
          return displayBlock(prefix, tex);
        }
        return `$$${tex}$$`;
      }
    )
    .replace(INLINE_MATH, (match, body: string) => {
      const tex = body.trim();
      // `$$` on one line stays inline math, and a lone `$` (such as a price)
      // elsewhere in the paragraph cannot pair with it.
      return tex ? `$$${tex}$$` : match;
    })
    .replace(BARE_ORDERED_MARKER, '$1 ');
}

export function normalizeAssistantMarkdown(text: string) {
  if (
    !text.includes('\\') &&
    !text.includes('$$') &&
    !/^[ \t]*\d{1,9}[.)][ \t]*$/m.test(text)
  ) {
    return text;
  }
  let output = '';
  let last = 0;
  for (const match of text.matchAll(CODE)) {
    const start = match.index ?? last;
    output += normalizeProse(text.slice(last, start)) + match[0];
    last = start + match[0].length;
  }
  return output + normalizeProse(text.slice(last));
}
