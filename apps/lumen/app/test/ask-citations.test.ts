import { expect, test } from 'bun:test';
import { type AskSource, citeAnswer } from '../src/generate/ask-context';

const numbered: AskSource[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, collectionId: 'notes', title: id, linked: false }));
const cite = (text: string) => { const { answer, citations } = citeAnswer(text, numbered); return [answer, citations.join('')]; };

test('one number, several numbers and ranges all name their records', () => {
  expect(cite('Paint is due [2].')).toEqual(['Paint is due [1].', 'b']);
  expect(cite('Paint [1, 2] and wood [3,1].')).toEqual(['Paint [1] [2] and wood [3] [1].', 'abc']);
  expect(cite('Both [2-4].')).toEqual(['Both [1] [2] [3].', 'bcd']);
  expect(cite('Both [1–3, 4]; again [4].')).toEqual(['Both [1] [2] [3] [4]; again [4].', 'abcd']);
  expect(cite('Cả hai [ghi chú] [1; 2]')).toEqual(['Cả hai [ghi chú] [1] [2]', 'ab']);
});

test('only numbers of records that were sent count', () => {
  expect(cite('Paint [1, 9].')).toEqual(['Paint [1].', 'a']);
  expect(cite('Paint [3-9].')).toEqual(['Paint [1].', 'c']);
  expect(cite('Paint [4-2].')).toEqual(['Paint [1] [2].', 'db']);
  expect(cite('Paint [9].')).toEqual(['Paint.', '']);
  expect(cite('Between [100, 200] litres, or [0-0].')).toEqual(['Between [100, 200] litres, or [0-0].', '']);
});

test('code and links keep their brackets', () => {
  for (const text of ['Use `list[1]` and `[1, 2]`.', '``a ` [1]``', '```js\nconst a = [1, 2];\n```', '~~~\n[1-3]\n~~~', 'Then\n```\n[1, 2]\nstill open',
    '[1](https://example.com/a) and [1, 2](notes.md "Title")', 'https://example.com/?id[1]=2']) expect(cite(text)).toEqual([text, '']);
  expect(cite('```\n[1]\n```\nPaint [2, 3]. It costs 5` or [1] more.')).toEqual(['```\n[1]\n```\nPaint [1] [2]. It costs 5` or [3] more.', 'bca']);
  expect(cite('```\n```\nPaint [2].\n\nA ` here [2].\n\nAnd ` there.')).toEqual(['```\n```\nPaint [1].\n\nA ` here [1].\n\nAnd ` there.', 'b']);
  expect(cite('Paint [2] (see the note), or [1](a.md).')).toEqual(['Paint [1] (see the note), or [1](a.md).', 'b']);
  expect(cite('See https://example.com/a [1].')).toEqual(['See https://example.com/a [1].', 'a']);
});

test('a long answer without an end to its code stays quick', () => {
  const started = performance.now();
  cite('`[1] '.repeat(4_000));
  cite('``` [1]\n'.repeat(2_500));
  cite('[1'.repeat(10_000));
  cite('[1,'.repeat(6_000));
  expect(performance.now() - started).toBeLessThan(2_000);
});
