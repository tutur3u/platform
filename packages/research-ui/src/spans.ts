import type { SourceSpan } from '@tuturuuu/research-core';

/** A highlight range: zero-based UTF-16 `start`, exclusive `end`. */
export type SpanRange = Pick<SourceSpan, 'start' | 'end'>;

export interface TextSegment {
  text: string;
  /** UTF-16 offsets into the full page text. */
  start: number;
  end: number;
  /** Index of the highlight among the visible ranges, or null for plain text. */
  highlight: number | null;
}

export interface Excerpt {
  segments: TextSegment[];
  /** True when text before or after the excerpt was left out. */
  clippedStart: boolean;
  clippedEnd: boolean;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * Moves an offset that falls between the two halves of a surrogate pair to
 * the pair's edge, so a highlight never renders half a character.
 */
export function alignToCodePoint(
  text: string,
  offset: number,
  direction: 'backward' | 'forward'
): number {
  if (
    offset > 0 &&
    offset < text.length &&
    isLowSurrogate(text.charCodeAt(offset)) &&
    isHighSurrogate(text.charCodeAt(offset - 1))
  )
    return direction === 'backward' ? offset - 1 : offset + 1;
  return offset;
}

/**
 * Keeps the ranges that fit the text, widens them to whole code points,
 * sorts them, and merges overlaps. Offsets are UTF-16 code units, the same
 * units as `String.prototype.slice`, so no conversion happens here.
 */
export function normalizeSpans(
  text: string,
  spans: readonly SpanRange[]
): SpanRange[] {
  const valid = spans
    .filter(
      ({ start, end }) =>
        Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start >= 0 &&
        end <= text.length &&
        start < end
    )
    .map(({ start, end }) => ({
      start: alignToCodePoint(text, start, 'backward'),
      end: alignToCodePoint(text, end, 'forward'),
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: SpanRange[] = [];
  for (const range of valid) {
    const last = merged.at(-1);
    if (last && range.start <= last.end)
      last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/** Splits text into plain and highlighted runs, in order. */
export function highlightSegments(
  text: string,
  spans: readonly SpanRange[],
  window: SpanRange = { start: 0, end: text.length }
): TextSegment[] {
  const segments: TextSegment[] = [];
  let cursor = window.start;
  let index = 0;
  for (const range of normalizeSpans(text, spans)) {
    const start = Math.max(range.start, window.start);
    const end = Math.min(range.end, window.end);
    if (start >= end) continue;
    if (start > cursor)
      segments.push({
        text: text.slice(cursor, start),
        start: cursor,
        end: start,
        highlight: null,
      });
    segments.push({
      text: text.slice(start, end),
      start,
      end,
      highlight: index,
    });
    index += 1;
    cursor = end;
  }
  if (cursor < window.end)
    segments.push({
      text: text.slice(cursor, window.end),
      start: cursor,
      end: window.end,
      highlight: null,
    });
  return segments;
}

/**
 * The part of a page worth showing: every highlight plus `context` code
 * units on each side, never cutting a surrogate pair.
 */
export function excerptAroundSpans(
  text: string,
  spans: readonly SpanRange[],
  context = 160
): Excerpt {
  const ranges = normalizeSpans(text, spans);
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last)
    return {
      segments: highlightSegments(text, [], {
        start: 0,
        end: alignToCodePoint(
          text,
          Math.min(text.length, context * 2),
          'forward'
        ),
      }),
      clippedStart: false,
      clippedEnd: text.length > context * 2,
    };
  const start = alignToCodePoint(
    text,
    Math.max(0, first.start - context),
    'backward'
  );
  const end = alignToCodePoint(
    text,
    Math.min(text.length, last.end + context),
    'forward'
  );
  return {
    segments: highlightSegments(text, ranges, { start, end }),
    clippedStart: start > 0,
    clippedEnd: end < text.length,
  };
}
