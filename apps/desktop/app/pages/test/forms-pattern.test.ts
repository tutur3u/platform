import { expect, test } from 'bun:test';
import * as d from '../src/ui/routes/forms/draft';
import { canCheck, matches } from '../src/ui/routes/forms/pattern';
import { wrongWith } from '../src/ui/routes/forms/tryout';
import { words } from './forms-help';

const TEXTS = [
  '',
  'a',
  'ab',
  'aab',
  'b-2',
  'AB-1234',
  'ab 12',
  '0901 234 567',
  'an@example.com',
  'one\ntwo',
  '\u00a0x\u2028',
  'Tiệm bánh',
  '😀',
  '_a_',
  ']',
  '^$',
  'a{2}',
  '\\',
  '-',
];
const REPEATS = ['*', '+', '?', '{2}', '{1,2}', '{0,}?'];
const KNOWN = [
  '',
  '^$',
  'a',
  '^a+$',
  '^a*?b$',
  '^(a|b)+$',
  '^(?:a|)b$',
  '^[A-Z]{2}-\\d{4}$',
  '^\\d{3,}',
  '^.{2,5}$',
  '^a{0}b?$',
  '[^a-z]',
  '[]',
  '[^]',
  '[\\w-]+@[\\w.-]+',
  '[a\\-z]',
  '[-a]$',
  '[\\b\\]]',
  '\\bab\\b',
  '\\Ba\\B',
  '\\s',
  '^\\S+$',
  '\\W\\D',
  '\\x61\\u0062',
  '\\0',
  '\\^\\$',
  '\\\\',
  '(^|\\s)12',
  '^(?:0|\\+84)[\\d ]{9,12}$',
  '^.$',
  '^..$',
  '[😀]',
  'ệ',
  'a|^b|2$',
  '(^)*b',
  '(\\b){2}a',
];

test('what it knows it decides as JavaScript does', () => {
  for (const pattern of KNOWN)
    for (const text of TEXTS)
      expect(matches(pattern, text), `${pattern} in ${text}`).toBe(
        new RegExp(pattern).test(text)
      );
});

test('nested repeats are evaluated only by the bounded matcher', () => {
  // The only all-a inputs in TEXTS are the empty string and "a".
  for (const text of TEXTS) {
    expect(matches('^(a*)*$', text)).toBe(text === '' || text === 'a');
    expect(matches('^(a|b*)*2', text)).toBe(false);
  }
  for (const [text, onlyA, throughTwo] of [
    ['aaaa', true, false],
    ['2', false, true],
    ['abb2rest', false, true],
    ['ab!2', false, false],
    ['a'.repeat(1_999) + '!', false, false],
  ] as const) {
    expect(matches('^(a*)*$', text)).toBe(onlyA);
    expect(matches('^(a|b*)*2', text)).toBe(throughTwo);
  }
});

test('patterns made up by chance are decided as JavaScript does, too', () => {
  let seed = 7;
  const chance = (most: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % most;
  };
  const pick = (from: string[]) => from[chance(from.length)]!;
  const make = (depth: number): string => {
    const kind = chance(depth ? 6 : 2);
    if (kind === 0) return pick(['a', 'b', '-', '[ab]', '[^a]']);
    if (kind === 1) return pick(['.', '\\w', '\\W', '\\b', '\\B', '^', '$']);
    if (kind === 2) return `(?:${make(depth - 1)}|${make(depth - 1)})`;
    if (kind === 3) return `(${make(depth - 1)})${pick(REPEATS)}`;
    return make(depth - 1) + make(depth - 1);
  };
  let found = 0;
  for (let count = 0; count < 3_000; count++) {
    const pattern = make(3);
    const length = chance(7);
    const text = Array.from({ length }, () => pick(['a', 'b', '-'])).join('');
    const right = new RegExp(pattern).test(text);
    if (right) found++;
    expect(matches(pattern, text), `${pattern} in ${text}`).toBe(right);
  }
  // Both answers come up often, so this can fail.
  expect(found).toBeGreaterThan(300);
  expect(found).toBeLessThan(2_700);
});
test('patterns that make the browser stand still end at once', () => {
  const long = `${'a'.repeat(1_999)}!`;
  const start = performance.now();
  for (const pattern of [
    '(a+)+$',
    '^(a|a)*$',
    '^(a|aa)+$',
    '^(.*a){12}$',
    '^([a-zA-Z]+)*$',
    '^(\\w+\\s?)*$',
    '(.*)*(.*)*(.*)*x',
    `^${'a?'.repeat(100)}${'a'.repeat(100)}$`,
  ])
    expect(matches(pattern, long), pattern).toBe(false);
  expect(performance.now() - start).toBeLessThan(5_000);
});
test('what it does not know or what grows too large is refused, never guessed', () => {
  const start = performance.now();
  for (const pattern of [
    '(a)\\1',
    '(?=a)a',
    '(?!b)a',
    '(?<=a)b',
    '(?<!a)b',
    '(?<name>a)',
    '\\k<name>',
    '\\p{L}',
    '\\cA',
    '\\u{61}',
    'a{',
    'a}',
    'a**',
    '^*',
    '(a',
    'a)',
    '[a',
    '[b-a]',
    '[\\d-x]',
    '[\\d-\\d]',
    '[\\w-\\w]',
    '[a-\\d]',
    'a{2,1}',
    '\\',
    'a{1,9999}',
    '((a{99}){99}){99}',
    '((){99999}){99999}',
    'a'.repeat(501),
  ]) {
    expect(canCheck(pattern), pattern).toBe(false);
    expect(matches(pattern, 'a'), pattern).toBeNull();
  }
  expect(matches('a', 'a'.repeat(2_001))).toBeNull();
  expect(performance.now() - start).toBeLessThan(2_000);
});
test('a try-out holds back what does not fit, and lets through what it can’t check', () => {
  const asked = (validationPattern: string, type: d.Kind = 'short_text') => ({
    ...d.newQuestion(type, words),
    sectionId: 'a',
    settings: { validationMode: 'regex' as const, validationPattern },
  });
  const says = (question: ReturnType<typeof asked>, answer: string) =>
    wrongWith(question, { [question.id]: answer });
  expect(says(asked('^[A-Z]{2}$'), ' AB ')).toBeNull();
  expect(says(asked('^[A-Z]{2}$'), 'ab')).toBe('value');
  expect(says(asked('^(?=a)b$'), 'x')).toBeNull();
  // The kind of the question still has its say.
  expect(says(asked('^(?=a)b$', 'number'), 'x')).toBe('value');
  expect(says(asked('^1', 'number'), '23')).toBe('value');
  expect(says(asked('^1', 'number'), '12')).toBeNull();
});
