import { expect, it } from 'vitest';
import { readTimeTrackingPage } from './time-tracking-page';

it.each([
  [undefined, 20],
  [null, 20],
  ['', 20],
  ['0', 20],
  ['-5', 20],
  ['many', 20],
  ['12abc', 20],
  ['50', 50],
  ['200', 200],
  ['1000', 200],
])('reads the limit %s as %i', (limit, expected) => {
  expect(readTimeTrackingPage({ limit }, 20)).toEqual({
    limit: expected,
    page: 1,
  });
});

it.each([
  ['3', 3],
  ['0', 1],
  ['last', 1],
  [undefined, 1],
])('reads the page %s as %i', (page, expected) => {
  expect(readTimeTrackingPage({ page }, 20).page).toBe(expected);
});
