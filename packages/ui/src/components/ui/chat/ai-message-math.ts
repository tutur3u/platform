/**
 * Prepares model markdown for Streamdown's math plugin (remark-math), which
 * reads only `$` and `$$` delimiters. Models often answer with LaTeX `\( \)`
 * and `\[ \]` delimiters or put an ordered-list marker alone on its line, so
 * those are rewritten before parsing. Fenced and inline code stay untouched.
 */

const CODE_SEGMENT = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/g;
const DISPLAY_MATH = /(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g;
// remark-math reads `$$x$$` sharing one line as inline math, so a formula
// alone on its line is reopened as a display block.
const DISPLAY_LINE = /^([ \t]*)\$\$([^\n$]+)\$\$[ \t]*$/gm;
const INLINE_MATH = /(?<!\\)\\\(((?:(?!\n\s*\n)[\s\S])+?)(?<!\\)\\\)/g;
// "2." alone on a line followed by the item text: CommonMark reads that as an
// empty item and a separate paragraph, so the marker renders on its own line.
const BARE_ORDERED_MARKER =
  /^([ \t]*\d{1,9}[.)])[ \t]*\n[ \t]*(?=\S)(?!\d{1,9}[.)](?:\s|$)|[-*+]\s)/gm;

function lineIndent(text: string, offset: number) {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const before = text.slice(lineStart, offset);
  return /^[ \t]*$/.test(before) ? before : null;
}

function normalizeProse(text: string) {
  return text
    .replace(DISPLAY_MATH, (match, body: string, offset: number) => {
      const tex = body.trim();
      if (!tex) return match;
      const after = text.slice(offset + match.length);
      const indent = lineIndent(text, offset);
      // A block on its own line becomes display math; inside a sentence it
      // stays inline so the surrounding paragraph is not split.
      if (indent !== null && /^[ \t]*(?:\n|$)/.test(after)) {
        return `$$\n${indent}${tex}\n${indent}$$`;
      }
      return `$$${tex}$$`;
    })
    .replace(INLINE_MATH, (match, body: string) => {
      const tex = body.trim();
      return tex ? `$${tex}$` : match;
    })
    .replace(BARE_ORDERED_MARKER, '$1 ')
    .replace(DISPLAY_LINE, (match, indent: string, body: string) => {
      const tex = body.trim();
      return tex ? `${indent}$$\n${indent}${tex}\n${indent}$$` : match;
    });
}

export function normalizeAssistantMarkdown(text: string) {
  if (
    !text.includes('\\') &&
    !text.includes('$$') &&
    !/^[ \t]*\d{1,9}[.)][ \t]*$/m.test(text)
  ) {
    return text;
  }
  return text
    .split(CODE_SEGMENT)
    .map((segment, index) =>
      index % 2 === 1 ? segment : normalizeProse(segment)
    )
    .join('');
}
