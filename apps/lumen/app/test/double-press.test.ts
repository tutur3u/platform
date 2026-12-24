import { expect, test } from 'bun:test';
import { isStray } from '../src/ui/lib/grow';

const press = (at: number, x = 100, y = 100) => ({ at, x, y });

test('the second half of a double click is stray on what the first one opened', () => {
  expect(isStray(press(0), press(90), 20)).toBe(true);
  // A hand moves a little between the two.
  expect(isStray(press(0), press(200, 103, 98), 20)).toBe(true);
});

test('the second half is stray on the page when the first one closed what lay over it', () => {
  expect(isStray(press(0), press(90), undefined, true)).toBe(true);
  expect(isStray(press(0), press(250), undefined, true)).toBe(true);
  expect(isStray(press(0), press(600), undefined, true)).toBe(false);
  expect(isStray(press(0), press(90, 180, 140), undefined, true)).toBe(false);
  // A slow double click, as the computer counts it.
  expect(isStray(press(0), press(900), undefined, true, 2000)).toBe(true);
});

test('every other press is meant', () => {
  // Quickly on another place.
  expect(isStray(press(0), press(90, 180, 140), 20)).toBe(false);
  // On the same place, once there was time to look.
  expect(isStray(press(0), press(600), 20)).toBe(false);
  // Twice on a word in a dialog that was open before.
  expect(isStray(press(1000), press(1090), 20)).toBe(false);
  // Not on something that opened, or the first press of all.
  expect(isStray(press(0), press(90), undefined)).toBe(false);
  expect(isStray(undefined, press(90), 20)).toBe(false);
});
