import { expect, test } from 'bun:test';
import * as d from '../src/ui/routes/forms/draft';
import { containsRichTextHtml } from '../src/ui/routes/forms/web/content';
import { linesOf, plain, toWords, typedIn } from '../src/ui/routes/forms/words';
import { full } from './forms-help';

const TYPED = [
  '<p>',
  '</p>',
  'What does <br> do?',
  '<p>Hello</p>',
  '<b>&lt;</b> & &amp;amp; &nbsp; "it\'s"',
  'One <li>\n- two\n\n  # three  ',
  'a <foo> b',
  'x <y and z> w',
  '<!-- no --> <img src=x onerror=alert(1)>',
  'a < b > c',
  '2 * 3 & snake_case',
  '',
];

test('a typed tag stays in the field after every key', () => {
  for (const typed of TYPED) {
    let field = '';
    let kept = '';
    for (const key of typed) {
      field += key;
      kept = toWords(field);
      // The field shows what is kept, so the next key goes behind it.
      expect(typedIn(kept)).toBe(field);
      field = typedIn(kept)!;
    }
    expect(typedIn(kept)).toBe(typed);
  }
});
test('a typed tag is still there after the form was closed, copied and sent as a file', () => {
  const draft = full();
  const typed = 'What does <br> do?';
  const [first, ...rest] = draft.sections as [d.Section, ...d.Section[]];
  const written: d.Draft = {
    ...draft,
    title: toWords(typed),
    sections: [
      {
        ...first,
        questions: first.questions.map((question) => ({
          ...question,
          title: toWords(typed),
          options: question.options.map((option) => ({
            ...option,
            label: toWords('<p>'),
          })),
        })),
      },
      ...rest,
    ],
  };
  const read = d.fromKept(d.toKept(written));
  if (!read.ok) throw new Error(read.why);
  for (const form of [read.draft, d.fromFile(d.toFile(written))!.draft]) {
    expect(typedIn(form.title)).toBe(typed);
    expect(plain(form.title)).toBe(typed);
    const choice = form.sections[0]!.questions.find(
      ({ type }) => type === 'single_choice'
    )!;
    expect(typedIn(choice.title)).toBe(typed);
    expect(typedIn(choice.options[0]!.label)).toBe('<p>');
    expect(plain(choice.options[0]!.label)).toBe('<p>');
  }
});
test('the web app gets a typed tag as text, and no other text changes', () => {
  for (const typed of TYPED) {
    const kept = toWords(typed);
    // What stays as typed must be no HTML for the web app.
    if (kept === typed) expect(containsRichTextHtml(kept)).toBe(false);
    else expect(kept).toMatch(/^<p>(?:[^<>]|<br \/>)*<\/p>$/);
  }
  expect(toWords('a < b')).toBe('a < b');
  expect(linesOf(toWords('One <li>\n\n- two'))).toEqual([
    { kind: 'text', text: 'One <li>' },
    { kind: 'text', text: '- two' },
  ]);
});
test('a text formatted on the web is told apart, and a plain one is not', () => {
  expect(typedIn('<p>Hello &amp; <strong>you</strong></p>')).toBeNull();
  expect(typedIn('<p>One</p><p>Two</p>')).toBeNull();
  expect(typedIn('<h2>Hello</h2>')).toBeNull();
  // Only a paragraph, so a change here takes no formatting away.
  expect(typedIn('<p>Hello &amp; you</p>')).toBe('Hello & you');
  expect(typedIn('a <foo> b')).toBe('a <foo> b');
});
