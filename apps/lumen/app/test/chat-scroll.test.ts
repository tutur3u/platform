import { expect, test } from 'bun:test';
import { isHidden, placeAfter } from '../src/ui/components/conversation-scroll';

// The last message ends at 1000, and 200 more came in below it.
const at = (top: number, before: number, more = {}) => ({ top, before, left: 1200 - top, below: 200, ...more });

test('what came in below the end stays apart while the reader is at the end', () => {
  expect(placeAfter(true, at(1000, 1000))).toEqual({ following: true, apart: true });
  // The box got smaller, so the browser moved the thread up a little.
  expect(placeAfter(true, at(980, 1000, { taller: true }))).toEqual({ following: true, apart: true });
});

test('going down to it makes it a part of the thread, and only its own end is the end then', () => {
  expect(placeAfter(true, at(1040, 1000))).toEqual({ following: false, apart: false });
  expect(placeAfter(true, at(1190, 1000))).toEqual({ following: true, apart: false });
  expect(placeAfter(true, at(1200, 1000))).toEqual({ following: true, apart: false });
});

test('a small move up leaves the end', () => {
  expect(placeAfter(true, at(997, 1000))).toEqual({ following: false, apart: false });
  expect(placeAfter(false, at(600, 400))).toEqual({ following: false, apart: false });
});

test('without anything below, the end of the thread is the end of the page', () => {
  expect(placeAfter(true, { top: 1000, before: 1000, left: 0, below: 0 })).toEqual({ following: true, apart: false });
  expect(placeAfter(false, { top: 990, before: 900, left: 10, below: 0 })).toEqual({ following: true, apart: false });
  expect(placeAfter(true, { top: 700, before: 1000, left: 300, below: 0 })).toEqual({ following: false, apart: false });
});

test('it is pointed out only while it is out of sight', () => {
  expect(isHidden(200, 200)).toBe(true);
  // Everything fits into the window, or nearly.
  expect(isHidden(0, 200)).toBe(false);
  expect(isHidden(20, 200)).toBe(false);
  expect(isHidden(300, 0)).toBe(false);
});
