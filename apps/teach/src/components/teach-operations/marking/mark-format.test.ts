import { describe, expect, it } from 'vitest';
import { formatMark, parseMark, searchable } from './mark-format';

describe('parseMark', () => {
  it.each([
    ['8,5', 8.5],
    ['8.5', 8.5],
    [' 0 ', 0],
    ['', null],
  ])('reads %j', (text, value) => {
    expect(parseMark(text, 10)).toEqual({ error: null, value });
  });

  it.each([
    ['10,5', 'above_max'],
    ['-1', 'below_zero'],
    ['8,', 'not_a_number'],
    ['1e3', 'not_a_number'],
    ['tám', 'not_a_number'],
  ])('refuses %j', (text, error) => {
    expect(parseMark(text, 10)).toEqual({ error, value: null });
  });

  it('has no limits without a maximum', () => {
    expect(parseMark('-2', null).value).toBe(-2);
    expect(parseMark('120', null).value).toBe(120);
  });
});

it('writes marks as the language does', () => {
  expect(formatMark(8.5, 'vi')).toBe('8,5');
  expect(formatMark(8.5, 'en')).toBe('8.5');
  expect(formatMark(null, 'vi')).toBe('');
});

it('searches without accents', () => {
  expect(searchable('Đọc hiểu Ngữ pháp')).toBe('doc hieu ngu phap');
});
