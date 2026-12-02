import { describe, expect, it } from 'vitest';
import {
  isSingleEmoji,
  MEET_REACTION_EMOJI_MAX_LENGTH,
  MEET_REACTION_EMOJI_SUPPORTED,
  toReactionEmoji,
} from './reaction-emoji';

describe('isSingleEmoji', () => {
  it.each([
    '\u{1F44D}',
    '❤️',
    '\u{1F44D}\u{1F3FD}',
    '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}',
    '\u{1F1FB}\u{1F1F3}',
    '1️⃣',
    '\u{1FAE0}',
  ])('accepts %s', (value) => {
    expect(isSingleEmoji(value)).toBe(true);
  });

  it.each([
    '',
    'a',
    '1',
    '#',
    'ok',
    '\u{1F44D}\u{1F44D}',
    '\u{1F44D} ',
    ' \u{1F44D}',
    '<b>\u{1F44D}</b>',
    '\u200D',
    '\u{1F44D}\n',
    'x'.repeat(MEET_REACTION_EMOJI_MAX_LENGTH + 1),
    // Not RGI: a lone keycap mark, doubled selectors, an unlisted ZWJ pair and
    // a bare tag sequence.
    '\u20E3',
    '\u{1F44D}\uFE0F\uFE0F',
    '\u{1F44D}\u200D\u{1F44D}',
    '\u{1F3F4}\u{E0067}\u{E0062}',
  ])('refuses %j', (value) => {
    expect(isSingleEmoji(value)).toBe(false);
  });

  it('refuses anything that is not a string', () => {
    for (const value of [null, undefined, 1, {}, ['\u{1F44D}']])
      expect(isSingleEmoji(value)).toBe(false);
  });
});

describe('toReactionEmoji', () => {
  it('drops the extra selector data sets add, keeping the same emoji', () => {
    expect(toReactionEmoji('\u{1F44D}\uFE0F')).toBe('\u{1F44D}');
    expect(toReactionEmoji('\u{1F610}\uFE0F')).toBe('\u{1F610}');
  });

  it('keeps selectors an RGI emoji needs', () => {
    expect(toReactionEmoji('❤️')).toBe('❤️');
    expect(toReactionEmoji('1️⃣')).toBe('1️⃣');
  });

  it('has no form for text or two emoji', () => {
    expect(toReactionEmoji('ok')).toBeNull();
    expect(toReactionEmoji('\u{1F44D}\uFE0F\u{1F44D}')).toBeNull();
  });
});

it('runs on runtimes that match RGI emoji', () => {
  // Workers and the browsers Meet supports have the `v` flag; elsewhere
  // custom reactions are off rather than checked loosely.
  expect(MEET_REACTION_EMOJI_SUPPORTED).toBe(true);
});
