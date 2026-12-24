import { expect, test } from 'bun:test';
import { isHidden, isUnderButton, needsWord, placeAfter } from '../src/ui/components/conversation-scroll';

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

test('a card is under the button while any of it is at the lower edge', () => {
  const edge = 700;
  expect(isUnderButton({ top: 100, bottom: 690 }, edge)).toBe(true);
  // Higher than the window.
  expect(isUnderButton({ top: -400, bottom: 1500 }, edge)).toBe(true);
  expect(isUnderButton({ top: 695, bottom: 1500 }, edge)).toBe(true);
  // Still below, and already above.
  expect(isUnderButton({ top: 700, bottom: 1500 }, edge)).toBe(false);
  expect(isUnderButton({ top: 100, bottom: 630 }, edge)).toBe(false);
});

test('somebody who is already writing when it comes is not told', () => {
  expect(needsWord({ left: 200, below: 200, writing: false })).toBe(true);
  expect(needsWord({ left: 200, below: 200, writing: true })).toBe(false);
  expect(needsWord({ left: 0, below: 200, writing: false })).toBe(false);
});
