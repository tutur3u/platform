import { expect, test } from 'bun:test';
import { firstFrom, heightOf, layOut, nearBy, PAGE_GAP, pageAt, spotAt } from '../src/ui/files/pdf-layout';

const sizes = [{ width: 600, height: 800 }, { width: 800, height: 600 }, { width: 600, height: 800 }];

test('every page has its place before any is drawn', () => {
  const laid = layOut(sizes, 300);
  expect(laid.pages).toEqual([{ top: PAGE_GAP, height: 400 }, { top: 2 * PAGE_GAP + 400, height: 225 }, { top: 3 * PAGE_GAP + 625, height: 400 }]);
  expect(laid.height).toBe(4 * PAGE_GAP + 1025);
  expect([-50, 0, 400, 420, 424, 660, 9_999].map((y) => pageAt(laid, y))).toEqual([0, 0, 0, 0, 1, 1, 2]);
  expect(layOut([], 300)).toEqual({ width: 300, pages: [], height: PAGE_GAP });
});

test('only pages near what is in sight are drawn', () => {
  const laid = layOut(Array.from({ length: 500 }, () => sizes[0]!), 300);
  const [first, last] = nearBy(laid, laid.pages[100]!.top, 600);
  expect(first).toBeGreaterThanOrEqual(97);
  expect(last).toBeLessThanOrEqual(104);
  expect(nearBy(laid, 0, 600)[0]).toBe(0);
  expect(nearBy(laid, laid.height, 600)[1]).toBe(499);
});

test('the same words stay in sight when the pages grow', () => {
  const [small, large] = [layOut(sizes, 300), layOut(sizes, 900)];
  for (const y of [PAGE_GAP, 200, 500, 700]) expect(heightOf(small, spotAt(small, y))).toBeCloseTo(y);
  const spot = spotAt(small, small.pages[2]!.top + 100);
  expect(heightOf(large, spot)).toBeCloseTo(large.pages[2]!.top + 300);
});

test('a search starts at the page in sight, and at the top when nothing follows', () => {
  const found = [1, 4, 9].map((page) => ({ page, boxes: [] }));
  expect([1, 2, 4, 5, 10].map((page) => firstFrom(found, page))).toEqual([0, 1, 1, 2, 0]);
});
