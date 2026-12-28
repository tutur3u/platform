import { expect, test } from 'bun:test';
import {
  isDocBlank,
  newDoc,
  openDoc,
  written,
} from '../src/ui/routes/docs/text';

const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });
const line = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

test('a stored text opens, and goes back as it came', () => {
  const text = doc(line('Xin chào'), { type: 'fromLater', attrs: { a: 1 } });
  const opened = openDoc(text);
  expect(opened.is).toBe('good');
  if (opened.is !== 'good') return;
  expect(opened.content.page?.type).toBe('doc');
  expect(opened.content.json()).toBe(text);
  expect(isDocBlank(opened.content)).toBe(false);
});
test('what can not be shown is not opened', () => {
  for (const text of ['', '{', 'null', '[]', '{"type":"paragraph"}'])
    expect(openDoc(text)).toEqual({ is: 'broken' });
  const locked = JSON.stringify({
    type: 'doc',
    attrs: { tuturuuuLock: { version: 1 } },
    content: [],
  });
  expect(openDoc(locked)).toEqual({ is: 'locked' });
});
test('a new document is blank and opens', () => {
  const fresh = newDoc();
  expect(isDocBlank(fresh)).toBe(true);
  expect(fresh.page?.content?.length).toBe(1);
  expect(openDoc(fresh.json()).is).toBe('good');
});
test('a written text is worked out once, and only when it is asked for', () => {
  let count = 0;
  const text = written(() => doc(line(`${++count}`)));
  expect(count).toBe(0);
  const first = text.json();
  expect(text.json()).toBe(first);
  expect(count).toBe(1);
});
