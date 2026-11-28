/**
 * Linear-time scanners for the Markdown-source helpers. Each one gives exactly
 * the result of the regular expression named in its comment, but walks the
 * input left to right without backtracking, so long or hostile page bodies
 * and titles cost O(n) (CodeQL js/polynomial-redos).
 */

/** `.` in a non-dotAll regex: anything except a line terminator. */
function isLineTerminator(code: number) {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
}

function hasLineTerminator(value: string) {
  for (let index = 0; index < value.length; index += 1)
    if (isLineTerminator(value.charCodeAt(index))) return true;
  return false;
}

/** `value.replace(/c+$/, '')` for a single character `c`. */
export function trimEndChar(value: string, char: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === char) end -= 1;
  return value.slice(0, end);
}

/**
 * First index >= `from` of any character in `chars`, or -1. Answers are
 * memoized, so the non-decreasing queries of one left-to-right scan read each
 * character at most once in total.
 */
function charFinder(value: string, chars: string) {
  let lastFrom = -1;
  let last = -1;
  return (from: number) => {
    if (lastFrom !== -1 && from >= lastFrom && (last === -1 || from <= last))
      return last;
    lastFrom = from;
    last = -1;
    for (let index = from; index < value.length; index += 1) {
      if (chars.includes(value.charAt(index))) {
        last = index;
        break;
      }
    }
    return last;
  };
}

/**
 * `<[^>]+>` with the global flag, each tag replaced by `replacement`. A `<`
 * that survives has no `>` after it or is the literal `<>`, so removing tags
 * can never assemble a new one; the loop still runs to a fixed point so the
 * result is tag-free by construction rather than by that argument (at most
 * two passes).
 */
export function stripHtmlTags(value: string, replacement: string): string {
  let current = value;
  for (;;) {
    const next = stripHtmlTagsOnce(current, replacement);
    if (next === current) return next;
    current = next;
  }
}

function stripHtmlTagsOnce(value: string, replacement: string): string {
  let out = '';
  let from = 0;
  let at = value.indexOf('<');
  while (at !== -1) {
    const end = value.indexOf('>', at + 1);
    // No `>` after this `<` means no later `<` has one either.
    if (end === -1) break;
    if (end === at + 1) {
      at = value.indexOf('<', end + 1);
      continue;
    }
    out += value.slice(from, at) + replacement;
    from = end + 1;
    at = value.indexOf('<', from);
  }
  return from === 0 ? value : out + value.slice(from);
}

/**
 * `\[([^\]]*)\]\([^)]*\)` (or with a leading `!` for images), global, each
 * link replaced by its text.
 */
export function replaceInlineLinks(value: string, image: boolean): string {
  const opener = image ? '![' : '[';
  let out = '';
  let from = 0;
  let at = value.indexOf(opener);
  while (at !== -1) {
    const close = value.indexOf(']', at + opener.length);
    if (close === -1) break;
    if (value[close + 1] !== '(') {
      // Every opener before `close` reaches this same `]` and fails too.
      at = value.indexOf(opener, close + 1);
      continue;
    }
    const end = value.indexOf(')', close + 2);
    // No `)` after this `](` means no later opener can close either.
    if (end === -1) break;
    out += value.slice(from, at) + value.slice(at + opener.length, close);
    from = end + 1;
    at = value.indexOf(opener, from);
  }
  return from === 0 ? value : out + value.slice(from);
}

/**
 * `\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]`, global, each wikilink
 * replaced by `render(target, label)`. Every part of that pattern is a
 * maximal run ended by a character the run excludes, so a start position
 * has at most one match and is decided with memoized lookups.
 */
export function replaceWikiLinks(
  value: string,
  render: (target: string, label: string | undefined) => string
): string {
  let at = value.indexOf('[[');
  if (at === -1) return value;
  const targetEnd = charFinder(value, ']|#');
  const anchorEnd = charFinder(value, ']|');
  const labelEnd = charFinder(value, ']');
  let out = '';
  let from = 0;
  while (at !== -1) {
    const start = at + 2;
    let end = targetEnd(start);
    if (end > start) {
      const target = value.slice(start, end);
      if (value[end] === '#') end = anchorEnd(end + 1);
      let label: string | undefined;
      if (end !== -1 && value[end] === '|') {
        const close = labelEnd(end + 1);
        if (close > end + 1) label = value.slice(end + 1, close);
        end = close > end + 1 ? close : -1;
      }
      if (end !== -1 && value[end] === ']' && value[end + 1] === ']') {
        out += value.slice(from, at) + render(target, label);
        from = end + 2;
        at = value.indexOf('[[', from);
        continue;
      }
    }
    at = value.indexOf('[[', at + 1);
  }
  return from === 0 ? value : out + value.slice(from);
}

/**
 * `/^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line)`: the ATX heading depth and its
 * raw content, or null.
 */
export function parseAtxHeading(
  line: string
): { depth: number; content: string } | null {
  let index = 0;
  while (index < 3 && line[index] === ' ') index += 1;
  const hashes = index;
  while (line[index] === '#') index += 1;
  const depth = index - hashes;
  if (depth < 1 || depth > 6) return null;
  const spaces = index;
  while (line[index] === ' ' || line[index] === '\t') index += 1;
  if (index === spaces) return null;
  // `.+` needs one character; a whitespace-only tail gives it the last one.
  if (index === line.length) {
    if (index - spaces < 2) return null;
    index -= 1;
  }
  const content = line.slice(index);
  return hasLineTerminator(content) ? null : { depth, content };
}

/** `value.replace(/[ \t]+#+$/, '')`: drops an ATX closing sequence. */
export function stripAtxClosingSequence(value: string): string {
  const hashes = trimEndChar(value, '#').length;
  if (hashes === value.length) return value;
  let start = hashes;
  while (start > 0 && (value[start - 1] === ' ' || value[start - 1] === '\t'))
    start -= 1;
  return start === hashes ? value : value.slice(0, start);
}

/**
 * `/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)`: a code fence marker and the text
 * after it, or null.
 */
export function parseCodeFence(
  line: string
): { marker: string; info: string } | null {
  let index = 0;
  while (index < 3 && line[index] === ' ') index += 1;
  const char = line[index];
  if (char !== '`' && char !== '~') return null;
  const start = index;
  while (line[index] === char) index += 1;
  if (index - start < 3) return null;
  const info = line.slice(index);
  return hasLineTerminator(info)
    ? null
    : { marker: line.slice(start, index), info };
}

const whitespace = /\s/;

function isWhitespace(char: string | undefined) {
  return char !== undefined && whitespace.test(char);
}

function isDigit(char: string | undefined) {
  return char !== undefined && char >= '0' && char <= '9';
}

/**
 * `value.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/g, '')`:
 * drops a leading heading, quote, list or task marker.
 */
export function stripBlockMarker(value: string): string {
  let index = 0;
  while (index < 3 && isWhitespace(value[index])) index += 1;
  const char = value[index];
  if (char === '#') {
    const start = index;
    while (value[index] === '#') index += 1;
    if (index - start > 6) return value;
  } else if (char === '>' || char === '-' || char === '*' || char === '+') {
    index += 1;
  } else if (isDigit(char)) {
    while (isDigit(value[index])) index += 1;
    if (value[index] !== '.' && value[index] !== ')') return value;
    index += 1;
  } else {
    return value;
  }
  if (!isWhitespace(value[index])) return value;
  while (isWhitespace(value[index])) index += 1;
  if (
    value[index] === '[' &&
    (value[index + 1] === ' ' ||
      value[index + 1] === 'x' ||
      value[index + 1] === 'X') &&
    value[index + 2] === ']' &&
    isWhitespace(value[index + 3])
  ) {
    index += 3;
    while (isWhitespace(value[index])) index += 1;
  }
  return value.slice(index);
}
