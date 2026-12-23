import { expect, test } from 'bun:test';
import { MarkdownManager } from '@tiptap/markdown';
import { extensions, keeps, toMarkdown } from '../src/ui/routes/notes/format';
import { titleOf } from '../src/ui/routes/notes/draft';

test('notes with everyday formatting open as a page and come back the same', () => {
  for (const note of [
    '', 'One line', '# Heading\n\nText with **bold**, *italic*, ~~gone~~ and `code`.', '- one\n- two\n  - nested',
    '* one\n* two', '1. one\n2. two', '- [ ] open\n- [x] done', '> quoted', '```ts\nconst a = 1;\n```', '---',
    'See [[Phoenix rollout]] and [a site](https://example.com).', '| A | B |\n| --- | --- |\n| 1 | 2 |', 'snake_case_name and 2 * 3', 'Tiếng Việt có dấu',
    '```html\n<b>kept</b>\n```', 'Use `<b>` here',
  ]) expect([note, keeps(note)]).toEqual([note, true]);
});

test('notes the page would change stay in Markdown', () => {
  for (const note of ['![chart](https://example.com/a.png)', '<details><summary>More</summary>Hidden</details>', 'A claim.[^1]\n\n[^1]: The source', 'Line<br>break', '<!-- hidden -->']) {
    expect([note, keeps(note)]).toEqual([note, false]);
  }
});

test('links and everyday characters are saved as they were typed', () => {
  const manager = new MarkdownManager({ extensions: extensions() });
  const back = (note: string) => toMarkdown(manager.parse(note));
  for (const note of [
    'Ask [[Mai Tran]] first', '**[[Mai Tran]]** and [[Q3 *draft* & notes|the draft]]', 'R&D in snake_case_name, 1 < 2 and 3 > 2',
    '`\\[\\[not a link\\]\\]` stays', '```\n\\[\\[code\\]\\] a_b &amp;\n```',
  ]) expect(back(note)).toBe(note);
  // Characters that would change the page are still escaped.
  const literal = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '*not bold* &amp; <b>x</b> _y_' }] }] };
  expect(manager.parse(toMarkdown(literal))).toEqual(literal);
});

test('a note without a title takes its first line', () => {
  expect(titleOf({ title: ' ', body: '\n## **Plan** for [[Friday]]\nMore', tags: '' })).toBe('Plan for Friday');
  expect(titleOf({ title: 'Mine', body: 'Other', tags: '' })).toBe('Mine');
  expect(titleOf({ title: '', body: ' \n', tags: '' })).toBe('');
});
