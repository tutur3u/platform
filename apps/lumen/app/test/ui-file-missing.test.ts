import { expect, test } from 'bun:test';
import { fileMissing } from '../src/ui/lib/load-pages';

test('a file that could not be read is known in each browser, and other errors are not', () => {
  for (const text of ['Failed to fetch dynamically imported module: http://127.0.0.1/assets/a.js', 'Importing a module script failed.', 'error loading dynamically imported module: http://127.0.0.1/assets/a.js']) {
    expect(fileMissing(new TypeError(text))).toBe(true);
  }
  expect(fileMissing(new TypeError('Failed to fetch'))).toBe(false);
  expect(fileMissing(undefined)).toBe(false);
});
