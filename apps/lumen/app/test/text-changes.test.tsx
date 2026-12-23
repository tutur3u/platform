import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { plainLines, plainStart, plainText, plainWords, shorten } from '../src/domain/plain-text';
import MarkdownRenderer from '../src/ui/components/markdown-renderer';
import type { Changes } from '../src/ui/components/markdown-changes';
import { I18nProvider } from '../src/ui/i18n';
import { incomingLabel } from '../src/ui/lib/link-words';
import { aroundChange, kindOfChange, markWords, unmatched, wordsOf } from '../src/ui/lib/text-changes';

// The page words its labels in the browser's language, which a test run does not have.
const original = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
beforeAll(() => {
  Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
  globalThis.document = { documentElement: {} } as Document;
});
afterAll(() => {
  globalThis.document = original.document;
  if (original.language) Object.defineProperty(navigator, 'language', original.language); else Reflect.deleteProperty(navigator, 'language');
});

const both = (before: string, after: string, whole = false) => (['before', 'after'] as const).map((side) => {
  const changes: Changes = { other: side === 'before' ? after : before, side, whole };
  return renderToStaticMarkup(<I18nProvider><MarkdownRenderer text={side === 'before' ? before : after} record changes={changes} /></I18nProvider>);
}) as [string, string];
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const marked = (html: string) => [...html.matchAll(/<(ins|del)[^>]*>(.*?)<\/\1>/g)].map((found) => `${found[1] === 'ins' ? '+' : '-'}${words(found[2]!)}`);

describe('plain text', () => {
  test('takes time that grows with the text, whatever signs repeat in it', () => {
    for (const part of ['-', '- ', '|-', '| ', ' ', '\t', '[', '[[', '[a](', '![', '[^', '<a', '<a b=', '<!--', '*a', '_a ', '**', '__a', '`', '`a', '> ', ':-', '\\', '\n- ']) {
      const text = `${part.repeat(Math.ceil(50_000 / part.length))} word`;
      const start = performance.now();
      plainText(text);
      expect({ part, slow: performance.now() - start > 1_000 }).toEqual({ part, slow: false });
    }
  });
  test('reads signs in a very long line', () => {
    const long = plainText('some **bold** words and a [link](https://example.com) '.repeat(200));
    expect(long.startsWith('some bold words and a link some bold')).toBe(true);
    expect(long.split(' ').filter((word) => word === 'words')).toHaveLength(200);
  });
  test('has no signs of Markdown', () => {
    expect(plainText('- **Birthday:** 4 April 2006\n- *Likes* `tea` and ~~coffee~~ [the menu](https://example.com/a_(b))')).toBe('Birthday: 4 April 2006 Likes tea and coffee the menu');
    expect(plainText('| Month | Spent |\n| --- | ---: |\n| **May** | $4 |')).toBe('Month · Spent May · $4');
    expect(plainText('Month | Spent\n--- | ---\nMay | 4')).toBe('Month · Spent May · 4');
    expect(plainText('- [ ] Buy milk\n- [x] Call\n> quoted\n1. first\n\n---\n\nTitle\n=====')).toBe('Buy milk Call quoted first Title');
    expect(plainText('```mermaid\ngraph TD\n```\nSee [[Spring garden|the garden]] and [[Lan]][^1]\n\n[^1]: A note\n[a]: https://example.com')).toBe('graph TD See the garden and Lan A note');
    expect(plainText('<b onclick="x()">Hi</b><!-- no --> there')).toBe('Hi there');
    expect(plainText('**Sinh nhật:** 4 tháng 4 năm 2006\r\n**Ghi chú**')).toBe('Sinh nhật: 4 tháng 4 năm 2006 Ghi chú');
  });

  test('keeps signs that mean themselves', () => {
    for (const text of ['2 * 3 * 4', 'snake_case_name and my__init__file', 'a < b and b > c', 'C# or #4', '3-4 people', '5 * a', 'x | y', '$5 ~ $6', '2006. A year'])
      expect(plainWords(text)).toBe(text);
    expect(plainWords('\\*not bold\\* and `**code**`')).toBe('*not bold* and **code**');
  });

  test('is cut between words, and a huge text costs no more', () => {
    expect(shorten('one two three four', 12)).toBe('one two…');
    expect(plainStart('## Plan\n\nWe open in May.', 100, { noHeadings: true })).toBe('We open in May.');
    expect(plainStart('## Plan', 100, { noHeadings: true })).toBe('Plan');
    expect(plainStart('- **2026-12-01** Call', 100, { day: () => '1 Dec 2026' })).toBe('1 Dec 2026 Call');
    for (const hostile of ['*'.repeat(200_000), '['.repeat(200_000), '`a'.repeat(100_000), '<a '.repeat(60_000), '_a '.repeat(60_000), '| '.repeat(100_000), `${'-'.repeat(1_000)} x`, `${'- '.repeat(800)}x`]) {
      const start = performance.now();
      expect(plainStart(hostile, 220).length).toBeLessThanOrEqual(220);
      expect(performance.now() - start).toBeLessThan(500);
    }
    expect(plainLines('')).toEqual([]);
  });
});

describe('a comparison', () => {
  test('finds the fewest changed items', () => {
    expect(unmatched(['a', 'b', 'c'], ['a', 'x', 'c', 'd'])).toEqual([[false, true, false], [false, true, false, true]]);
    expect(unmatched([], ['a'])).toEqual([[], [true]]);
    expect(unmatched(Array(2_000).fill('a'), Array(2_000).fill('b'))).toBeNull();
    expect(wordsOf('Born 04/04/2006, in Huế.')).toEqual(['Born', '04/04/2006', ',', 'in', 'Huế', '.']);
  });

  test('marks one text for another when little is shared', () => {
    const [before, after] = markWords([wordsOf('The hall is red and small')], [wordsOf('Nobody answered the letter from the bank and left')]);
    expect(before.words.flat().every(Boolean)).toBe(true);
    expect(after.words.flat().every(Boolean)).toBe(true);
  });

  test('drops the same parts around a change without cutting code', () => {
    expect(aroundChange('A\n\nB\n\nC', 'A\n\nX\n\nC')).toEqual(['B\n', 'X\n']);
    expect(aroundChange('```\na\n\nb\n```\n\nEnd', '```\na\n\nc\n```\n\nEnd')).toEqual(['```\na\n\nb\n```\n', '```\na\n\nc\n```\n']);
  });

  test('tells a new look from new words', () => {
    expect(kindOfChange('**Name:** Lan', '*Name:* Lan')).toMatchObject({ lookOnly: true, sameWords: true });
    expect(kindOfChange('* One\n* Two', '- One\n- Two').lookOnly).toBe(true);
    expect(kindOfChange('- [ ] Milk', '- [x] Milk')).toMatchObject({ lookOnly: false, sameWords: true });
    expect(kindOfChange('[a](https://a.example)', '[a](https://b.example)')).toMatchObject({ lookOnly: false, sameWords: true });
    expect(kindOfChange('One', 'One\nTwo')).toEqual({ removed: false, added: true, lookOnly: false, sameWords: false });
    expect(kindOfChange('One\nTwo', 'Two\nOne')).toMatchObject({ lookOnly: false });
  });
});

describe('a rendered change', () => {
  test('marks changed words in the rendered text and leaves out the rest', () => {
    const [before, after] = both('- **Birthday:** 4 April 2006\n- **City:** Huế', '- **Birthday:** 5 April 2006\n- **City:** Huế');
    expect(words(before)).toBe('Birthday: 4 April 2006');
    expect(words(after)).toBe('Birthday: 5 April 2006');
    expect([marked(before), marked(after)]).toEqual([['-4'], ['+5']]);
    expect(before + after).not.toContain('**');
    expect(words(both('- a b c\n- d', '- a b x\n- d', true)[1])).toBe('a b x d');
  });

  test('says nothing twice when everything is new', () => {
    const [, after] = both('', '**Birthday:** 4 April 2006');
    expect(words(after)).toBe('Birthday: 4 April 2006');
    expect(marked(after)).toEqual([]);
  });

  test('keeps the head of a table, the numbers of a list, dates and links', () => {
    const table = (spent: string) => `| Month | Spent |\n| --- | --- |\n| May | 4 |\n| June | ${spent} |`;
    const [, row] = both(table('5'), table('6'));
    expect(words(row)).toBe('Month Spent June 6');
    expect(marked(row)).toEqual(['+6']);
    expect(both('1. a\n2. b c d\n3. e', '1. a\n2. b c x\n3. e')[1]).toContain('value="2"');
    const [, dated] = both('- 2026-03-04 Call An', '- 2026-03-05 Call An');
    expect(dated).toMatch(/<ins[^>]*><time/);
    expect(marked(both('See [the plan](https://a.example) now', 'See [the plan](https://b.example) now')[1])).toEqual(['+the plan']);
    // Struck-out text of the entry is not a removal.
    expect(both('one ~~two~~ three', 'one ~~two~~ four')[1]).toContain('<s>two</s>');
  });

  test('a long part shows the words around its change', () => {
    const long = (word: string) => `${'before it '.repeat(60)}${word} ${'after it '.repeat(60)}`;
    const [, after] = both(long('red'), long('green'));
    expect(marked(after)).toEqual(['+green']);
    expect(words(after).length).toBeLessThan(200);
    expect(words(after)).toStartWith('…');
  });

  test('hostile text stays text and does not hold the page', () => {
    const [, after] = both('safe', '<img src=x onerror=alert(1)><script>alert(1)</script>\n\n[x](javascript:alert(1)) ![pic](https://example.com/a.png)');
    expect(after).not.toMatch(/<script|<img|onerror|javascript:|example\.com/);
    const start = performance.now();
    both('a b c '.repeat(20_000), 'a c d '.repeat(20_000));
    both('- x\n'.repeat(4_000), '- y\n'.repeat(4_000));
    expect(performance.now() - start).toBeLessThan(8_000);
  });
});

test('a link reads the right way from the record it points to', () => {
  expect(incomingLabel('about')).toBe('subject of');
  expect(incomingLabel(' Is part of ')).toBe('includes');
  expect(incomingLabel('nói về')).toBe('được nói đến trong');
  expect(incomingLabel('Works with')).toBe('works with');
  expect(incomingLabel('child of')).toBe('parent of');
  expect(incomingLabel('Signed the lease for')).toBe('← Signed the lease for');
  expect(incomingLabel('')).toBe('');
});
