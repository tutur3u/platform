import { MAX_EXCERPT_CHARS, isWsCharCode, trimSpan, type Span } from './outline-spans';

const WORD_RE = /[\p{L}\p{N}]/gu;
/** Headings that follow each other with nothing between them share one excerpt up to this length. */
const MAX_HEADING_RUN = MAX_EXCERPT_CHARS / 2;

/** Moves a cut back to a space, so no word is halved, unless there is none close by. */
function cutAtSpace(text: string, start: number, end: number): number {
  if (end >= text.length) return end;
  for (let i = end; i > end - 200 && i > start; i -= 1) if (isWsCharCode(text.charCodeAt(i))) return i;
  return end;
}

/**
 * Returns a function that gives a span with only headings the text that belongs with it: what comes next,
 * or at the end of a document what came before. A span with words of its own comes back as it is.
 * `headings` are in order and do not overlap.
 */
export function bodyFinder(text: string, headings: readonly Span[]): (span: Span) => Span {
  // The first word between two headings, looked up once so that many empty headings stay cheap.
  const firstWord = new Array<number>(headings.length + 1).fill(-1);
  for (let i = 0; i <= headings.length; i += 1) {
    const from = headings[i - 1]?.end ?? 0;
    const at = text.slice(from, headings[i]?.start ?? text.length).search(WORD_RE);
    if (at >= 0) firstWord[i] = from + at;
  }
  // The nearest gap with words at or after each gap, and before it.
  const next = new Array<number>(headings.length + 1).fill(-1);
  const previous = new Array<number>(headings.length + 1).fill(-1);
  for (let i = headings.length, found = -1; i >= 0; i -= 1) next[i] = found = firstWord[i]! >= 0 ? i : found;
  for (let i = 0, found = -1; i <= headings.length; i += 1) previous[i] = found = firstWord[i]! >= 0 ? i : found;

  let last: { from: number; until: number; span: Span } | undefined;
  return (span) => {
    // The first heading that ends after the start of the span.
    let low = 0;
    let high = headings.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (headings[middle]!.end > span.start) high = middle;
      else low = middle + 1;
    }
    const heading = headings[low];
    if (!heading) return span;
    if (span.start < heading.start) {
      WORD_RE.lastIndex = span.start;
      const word = WORD_RE.exec(text);
      if (word && word.index < Math.min(span.end, heading.start)) return span;
    }
    const after = next[low + 1]!;
    if (after >= 0 && firstWord[after]! < span.end) return span;
    if (last && span.start >= last.from && span.end <= last.until) return last.span;

    let start = span.start;
    let end = Math.max(span.end, Math.min(text.length, start + MAX_EXCERPT_CHARS));
    let until = Math.min(end, start + MAX_HEADING_RUN);
    if (after >= 0) {
      if (firstWord[after]! < end) {
        end = Math.min(end, headings[after]?.start ?? text.length);
        until = Math.min(until, firstWord[after]!);
      }
    } else if (previous[low]! >= 0) {
      // Nothing follows, so the excerpt ends with the heading and shows what stood before it.
      end = span.end;
      until = end;
      const from = previous[low]!;
      start = Math.max(headings[from - 1]?.start ?? 0, end - MAX_EXCERPT_CHARS);
      while (start > 0 && start < span.start && !isWsCharCode(text.charCodeAt(start - 1))) start += 1;
    }
    end = cutAtSpace(text, Math.max(start, span.end), Math.min(end, start + MAX_EXCERPT_CHARS));
    last = { from: span.start, until, span: trimSpan(text, start, end) };
    return last.span;
  };
}
