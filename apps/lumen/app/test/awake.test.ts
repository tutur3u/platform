import { expect, test } from 'bun:test';
import { countdown } from '../src/data/awake';

test('time the computer sleeps does not count towards a limit', () => {
  let clock = 1_000_000;
  const left = countdown(60_000, () => clock);
  for (let tick = 0; tick < 100; tick += 1) { clock += 20; left(); }
  expect(left()).toBe(58_000);
  // Eight hours with the lid closed.
  clock += 8 * 60 * 60_000;
  expect(left()).toBe(57_000);
  // A clock that is set back gives no time back.
  clock -= 60_000;
  expect(left()).toBe(57_000);
  for (let tick = 0; tick < 57; tick += 1) { clock += 1_000; left(); }
  expect(left()).toBe(0);
});
