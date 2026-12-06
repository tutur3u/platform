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

/**
 * Replaces each `<script…</script>` or `<style…</style>` span (ASCII
 * case-insensitive, requiring a tag-name boundary after the element name) with
 * a space. Each closing-tag search resumes past the previous match, and a name
 * with no closing tag left is not searched again.
 */
export function dropRawTextElements(html: string): string {
  const closers = { script: /<\/script>/giu, style: /<\/style>/giu };
  const exhausted = new Set<string>();
  let out = '';
  let index = 0;
  let open = html.indexOf('<');
  while (open !== -1) {
    const name = rawTextElements.find(
      (candidate) =>
        !exhausted.has(candidate) &&
        html.slice(open + 1, open + 1 + candidate.length).toLowerCase() ===
          candidate &&
        isTagNameBoundary(html[open + 1 + candidate.length])
    );
    if (name) {
      const closer = closers[name];
      closer.lastIndex = open + 1 + name.length;
      const end = closer.exec(html);
      if (end) {
        out += `${html.slice(index, open)} `;
        index = end.index + end[0].length;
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
