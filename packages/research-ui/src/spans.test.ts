import { describe, expect, it } from 'vitest';
import {
  alignToCodePoint,
  excerptAroundSpans,
  highlightSegments,
  normalizeSpans,
} from './spans';

const highlighted = (text: string, spans: { start: number; end: number }[]) =>
  highlightSegments(text, spans)
    .filter((segment) => segment.highlight !== null)
    .map((segment) => segment.text);

describe('highlightSegments', () => {
  const text = 'Company: Harbor Logistics JSC · Registered: 14/03/2019';

  it('highlights exactly [start, end) with no extra or missing unit', () => {
    const start = text.indexOf('Harbor');
    const end = start + 'Harbor Logistics JSC'.length;
    expect(highlighted(text, [{ start, end }])).toEqual([
      'Harbor Logistics JSC',
    ]);
    const segments = highlightSegments(text, [{ start, end }]);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(segments[0]).toMatchObject({ text: 'Company: ', end: start });
    expect(segments[2]?.text.startsWith(' ·')).toBe(true);
  });

  it('treats the first unit as offset 0 and the end as exclusive', () => {
    expect(highlighted('abc', [{ start: 0, end: 1 }])).toEqual(['a']);
    expect(highlighted('abc', [{ start: 2, end: 3 }])).toEqual(['c']);
    expect(highlighted('abc', [{ start: 0, end: 3 }])).toEqual(['abc']);
  });

  it('counts UTF-16 code units, so astral characters take two', () => {
    // U+21A38 is one code point and two UTF-16 units.
    const page = 'Chữ Nôm 𡨸 · Ngày đăng ký: 14/03/2019';
    const start = page.indexOf('14/03/2019');
    expect(start).toBe(Array.from(page).indexOf('1') + 1);
    expect(highlighted(page, [{ start, end: start + 10 }])).toEqual([
      '14/03/2019',
    ]);
  });

  it('widens a range that cuts a surrogate pair to the whole character', () => {
    const page = 'a𡨸b';
    expect(highlighted(page, [{ start: 2, end: 3 }])).toEqual(['𡨸']);
    expect(highlighted(page, [{ start: 0, end: 2 }])).toEqual(['a𡨸']);
    for (const segment of highlightSegments(page, [{ start: 2, end: 4 }]))
      expect(segment.text.isWellFormed()).toBe(true);
  });

  it('drops ranges outside the text and merges overlaps', () => {
    expect(
      normalizeSpans('abcdef', [
        { start: -1, end: 2 },
        { start: 4, end: 9 },
        { start: 3, end: 3 },
        { start: 1.5, end: 2 },
        { start: 3, end: 5 },
        { start: 0, end: 2 },
        { start: 1, end: 3 },
      ])
    ).toEqual([{ start: 0, end: 5 }]);
  });

  it('keeps a range ending at the last unit and drops one a unit past it', () => {
    expect(normalizeSpans('abcdef', [{ start: 4, end: 6 }])).toEqual([
      { start: 4, end: 6 },
    ]);
    expect(normalizeSpans('abcdef', [{ start: 4, end: 7 }])).toEqual([]);
    expect(normalizeSpans('abcdef', [{ start: 6, end: 7 }])).toEqual([]);
  });

  it('leaves plain text untouched when no range is valid', () => {
    expect(highlightSegments('plain', [{ start: 9, end: 12 }])).toEqual([
      { text: 'plain', start: 0, end: 5, highlight: null },
    ]);
  });
});

describe('alignToCodePoint', () => {
  it('moves only offsets that sit inside a pair', () => {
    expect(alignToCodePoint('a𡨸b', 2, 'backward')).toBe(1);
    expect(alignToCodePoint('a𡨸b', 2, 'forward')).toBe(3);
    expect(alignToCodePoint('a𡨸b', 1, 'forward')).toBe(1);
    expect(alignToCodePoint('a𡨸b', 3, 'backward')).toBe(3);
  });
});

describe('excerptAroundSpans', () => {
  it('clips long pages around the highlights without splitting a pair', () => {
    const page = `${'x'.repeat(199)}𡨸 the quote ${'y'.repeat(300)}`;
    const start = page.indexOf('the quote');
    const excerpt = excerptAroundSpans(page, [{ start, end: start + 9 }], 12);
    expect(excerpt.clippedStart).toBe(true);
    expect(excerpt.clippedEnd).toBe(true);
    const joined = excerpt.segments.map((segment) => segment.text).join('');
    expect(joined.isWellFormed()).toBe(true);
    expect(joined).toContain('the quote');
    expect(
      excerpt.segments.find((segment) => segment.highlight === 0)?.text
    ).toBe('the quote');
  });

  it('shows the start of the page when nothing is highlighted', () => {
    const excerpt = excerptAroundSpans('short page', []);
    expect(excerpt.clippedStart).toBe(false);
    expect(excerpt.clippedEnd).toBe(false);
    expect(excerpt.segments).toHaveLength(1);
  });
});
