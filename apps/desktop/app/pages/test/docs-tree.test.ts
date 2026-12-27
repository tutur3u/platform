import { expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/docs';
import { above, type Leaf, treeOf } from '../src/ui/routes/docs/tree';

const row = (
  id: string,
  parent: string | null = null,
  more: Partial<Leaf> = {}
): Leaf => ({
  id,
  title: id,
  line: '',
  parent,
  position: 0,
  changed_at: 1,
  ...more,
});
const names = (rows: Leaf[], ...unfolded: string[]) =>
  treeOf(rows, new Set(unfolded)).map(({ id, level }) => `${level} ${id}`);

test('pages stand below the one they lie in, once it is unfolded', () => {
  const rows = [row('c', 'b'), row('b', 'a'), row('a'), row('d')];
  expect(names(rows)).toEqual(['0 a', '0 d']);
  expect(names(rows, 'a')).toEqual(['0 a', '1 b', '0 d']);
  expect(names(rows, 'a', 'b')).toEqual(['0 a', '1 b', '2 c', '0 d']);
  // What is folded away stays away, also when a page inside is unfolded.
  expect(names(rows, 'b')).toEqual(['0 a', '0 d']);
  const [a, d] = treeOf(rows, new Set());
  expect([a?.hasInside, d?.hasInside]).toEqual([true, false]);
});
test('no page is ever missing from the list', () => {
  // Its parent is beyond the end of the list, or in the trash.
  expect(names([row('a', 'gone')])).toEqual(['0 a']);
  // The store allows no circle, but a page in one must still be found.
  const circle = [row('a', 'b'), row('b', 'a'), row('c', 'c')];
  const all = treeOf(circle, new Set(['a', 'b', 'c'])).map(({ id }) => id);
  expect(all.toSorted()).toEqual(['a', 'b', 'c']);
});
test('the newest comes first at the top, and pages inside go by their name', () => {
  const old = { changed_at: 1 };
  const late = { changed_at: 9 };
  expect(names([row('a', null, old), row('b', null, late)])).toEqual([
    '0 b',
    '0 a',
  ]);
  const chapters = [
    row('book'),
    row('10 End', 'book', late),
    row('2 Middle', 'book', old),
    row('9 First', 'book', { position: -1 }),
  ];
  expect(names(chapters, 'book')).toEqual([
    '0 book',
    '1 9 First',
    '1 2 Middle',
    '1 10 End',
  ]);
});
test('the pages that one lies in, the nearest first', () => {
  const rows = [row('a'), row('b', 'a'), row('c', 'b'), row('x', 'x')];
  expect(above(rows, 'c')).toEqual(['b', 'a']);
  expect(above(rows, 'a')).toEqual([]);
  expect(above(rows, 'x')).toEqual([]);
  expect(above(rows, undefined)).toEqual([]);
});
test('both languages have the same places for values', () => {
  const places = (text: string) => text.match(/\{\w+\}/g) ?? [];
  for (const [name, text] of Object.entries(en))
    expect(places(vi[name as keyof typeof en])).toEqual(places(text));
});
