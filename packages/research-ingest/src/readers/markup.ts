/**
 * Linear-time markup helpers for text extraction. Extracted text feeds
 * retrieval only and is never rendered as HTML; these scanners keep hostile
 * documents from triggering super-linear regex backtracking.
 */

/**
 * Replaces every tag (`<`, at least one character, then the next `>`) with
 * `replace(inner)` in one left-to-right pass. A `<` with no later `>` and an
 * empty `<>` stay as text, so the result holds no tag and stripping it again
 * leaves it unchanged.
 */
export function stripTags(
  text: string,
  replace: (inner: string) => string = () => ''
): string {
  let out = '';
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf('<', index);
    if (open === -1) break;
    if (text[open + 1] === '>') {
      out += text.slice(index, open + 1);
      index = open + 1;
      continue;
    }
    const close = text.indexOf('>', open + 1);
    // No later `>` closes this or any following `<`.
    if (close === -1) break;
    out += text.slice(index, open) + replace(text.slice(open + 1, close));
    index = close + 1;
  }
  return out + text.slice(index);
}

const rawTextElements = ['script', 'style'] as const;

function isTagNameBoundary(char: string | undefined): boolean {
  return (
    char === '>' ||
    char === '/' ||
    char === ' ' ||
    char === '\t' ||
    char === '\n' ||
    char === '\r' ||
    char === '\f'
  );
}

function matchesAsciiTagName(
  html: string,
  start: number,
  lowerName: string
): boolean {
  if (start + lowerName.length > html.length) return false;
  for (let i = 0; i < lowerName.length; i++) {
    const code = html.charCodeAt(start + i);
    const lower = code >= 65 && code <= 90 ? code + 32 : code;
    if (lower !== lowerName.charCodeAt(i)) return false;
  }
  return true;
}

function findRawTextCloserEnd(
  html: string,
  from: number,
  name: (typeof rawTextElements)[number]
): number {
  let cursor = html.indexOf('</', from);
  while (cursor !== -1) {
    const afterName = cursor + 2 + name.length;
    if (
      matchesAsciiTagName(html, cursor + 2, name) &&
      isTagNameBoundary(html[afterName])
    ) {
      if (html[afterName] === '>') return afterName + 1;
      const close = html.indexOf('>', afterName + 1);
      // No later `>` closes this or any following closer tag.
      if (close === -1) return -1;
      return close + 1;
    }
    cursor = html.indexOf('</', cursor + 2);
  }
  return -1;
}

/**
 * Replaces each `<script…</script>` or `<style…</style>` span (ASCII
 * case-insensitive, requiring a tag-name boundary after both opening and
 * closing element names) with a space. Each closing-tag search resumes past
 * the previous match, and a name with no closing tag left is not searched
 * again.
 */
export function dropRawTextElements(html: string): string {
  const exhausted = new Set<string>();
  let out = '';
  let index = 0;
  let open = html.indexOf('<');
  while (open !== -1) {
    const name = rawTextElements.find(
      (candidate) =>
        !exhausted.has(candidate) &&
        matchesAsciiTagName(html, open + 1, candidate) &&
        isTagNameBoundary(html[open + 1 + candidate.length])
    );
    if (name) {
      const end = findRawTextCloserEnd(html, open + 1 + name.length, name);
      if (end !== -1) {
        out += `${html.slice(index, open)} `;
        index = end;
        open = html.indexOf('<', index);
        continue;
      }
      exhausted.add(name);
    }
    open = html.indexOf('<', open + 1);
  }
  return out + html.slice(index);
}

const entities: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
};

/** Decodes the basic named entities in one pass, so `&amp;lt;` stays `&lt;`. */
export function decodeBasicEntities(text: string): string {
  return text.replace(
    /&(nbsp|amp|lt|gt|quot|#39);/gu,
    (match, name: string) => entities[name] ?? match
  );
}

/** Removes trailing NUL characters without a backtracking regex. */
export function trimTrailingNul(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0) end--;
  return end === text.length ? text : text.slice(0, end);
}

function isJsWhitespace(code: number): boolean {
  if (code === 32 || (code >= 9 && code <= 13)) return true;
  if (code < 160) return false;
  return (
    code === 0x00a0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

function asciiLower(code: number): number {
  return code >= 65 && code <= 90 ? code + 32 : code;
}

function matchClosingBlockTagEnd(html: string, open: number): number {
  const c2 = asciiLower(html.charCodeAt(open + 2));
  const c3 = html.charCodeAt(open + 3);
  if (c2 === 112 && c3 === 62) return open + 4;
  if (c2 === 104 && c3 >= 48 && c3 <= 57 && html.charCodeAt(open + 4) === 62) {
    return open + 5;
  }
  const c3l = asciiLower(c3);
  if (
    ((c2 === 116 && c3l === 114) || (c2 === 108 && c3l === 105)) &&
    html.charCodeAt(open + 4) === 62
  ) {
    return open + 5;
  }
  if (
    c2 === 100 &&
    c3l === 105 &&
    asciiLower(html.charCodeAt(open + 4)) === 118 &&
    html.charCodeAt(open + 5) === 62
  ) {
    return open + 6;
  }
  return -1;
}

/**
 * Replaces `<br>` (with optional whitespace and `/`) and closing block tags
 * (`</p>`, `</div>`, `</tr>`, `</li>`, `</h0>`–`</h9>`) with `\n` in one
 * left-to-right pass. Every character is scanned at most once.
 */
export function replaceBreakTags(html: string): string {
  let out = '';
  let outStart = 0;
  let cursor = html.indexOf('<');
  while (cursor !== -1) {
    const next = html.charCodeAt(cursor + 1);
    if (
      (next === 98 || next === 66) &&
      (html.charCodeAt(cursor + 2) === 114 ||
        html.charCodeAt(cursor + 2) === 82)
    ) {
      let scan = cursor + 3;
      while (scan < html.length && isJsWhitespace(html.charCodeAt(scan))) {
        scan++;
      }
      if (scan < html.length && html.charCodeAt(scan) === 47) {
        scan++;
      }
      if (scan < html.length && html.charCodeAt(scan) === 62) {
        out += `${html.slice(outStart, cursor)}\n`;
        outStart = scan + 1;
        cursor = html.indexOf('<', outStart);
        continue;
      }
      cursor = html.indexOf('<', scan);
      continue;
    }
    if (next === 47) {
      const end = matchClosingBlockTagEnd(html, cursor);
      if (end !== -1) {
        out += `${html.slice(outStart, cursor)}\n`;
        outStart = end;
        cursor = html.indexOf('<', end);
        continue;
      }
    }
    cursor = html.indexOf('<', cursor + 1);
  }
  return outStart === 0 ? html : out + html.slice(outStart);
}

/**
 * Collapses runs of ASCII space/tab to a single space, collapses two or more
 * newlines separated only by whitespace to `\n\n`, and trims leading/trailing
 * whitespace in linear time without backtracking regexes.
 */
export function collapseEmailWhitespace(text: string): string {
  let horizontal = '';
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 32 || code === 9) {
      let end = i + 1;
      while (
        end < text.length &&
        (text.charCodeAt(end) === 32 || text.charCodeAt(end) === 9)
      ) {
        end++;
      }
      if (end - i > 1 || code === 9) {
        horizontal += `${text.slice(start, i)} `;
        start = end;
      }
      i = end;
    } else {
      i++;
    }
  }
  const collapsed = start === 0 ? text : horizontal + text.slice(start);

  let out = '';
  let outStart = 0;
  let pos = collapsed.indexOf('\n');
  while (pos !== -1) {
    let scan = pos + 1;
    let lastNewline = pos;
    while (scan < collapsed.length) {
      const code = collapsed.charCodeAt(scan);
      if (code === 10) {
        lastNewline = scan;
        scan++;
      } else if (isJsWhitespace(code)) {
        scan++;
      } else {
        break;
      }
    }
    if (lastNewline > pos) {
      out += `${collapsed.slice(outStart, pos)}\n\n`;
      outStart = lastNewline + 1;
    }
    pos = collapsed.indexOf('\n', scan);
  }
  return (outStart === 0 ? collapsed : out + collapsed.slice(outStart)).trim();
}
