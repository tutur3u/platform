import { afterEach, expect, test } from 'bun:test';
import { base64 } from '../src/ui/lib/base64';
import { fileBase64 } from '../src/ui/lib/import-files';

const own = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64')!;
afterEach(() => { Object.defineProperty(Uint8Array.prototype, 'toBase64', own); });
/** A browser that has no way of its own. */
const older = () => { delete (Uint8Array.prototype as { toBase64?: unknown }).toBase64; };
/** Every byte there is, in a row that does not repeat with the pieces. */
const some = (length: number) => Uint8Array.from({ length }, (_, at) => (at * 7 + (at >> 8)) % 256);
const PIECE = 24_576;

test('the way of the browser is used where it has one', () => {
  let asked = 0;
  Object.defineProperty(Uint8Array.prototype, 'toBase64', { ...own, value() { asked += 1; return 'own'; } });
  expect([base64(some(5)), asked]).toEqual(['own', 1]);
});

test('without it the letters are the same, for every length around the end of a piece', () => {
  older();
  expect('toBase64' in Uint8Array.prototype).toBe(false);
  for (const length of [0, 1, 2, 3, 4, 255, PIECE - 1, PIECE, PIECE + 1, PIECE * 2 + 2]) expect(base64(some(length))).toBe(Buffer.from(some(length)).toString('base64'));
  // A part of longer bytes is only that part.
  expect(base64(some(100).subarray(10, 21))).toBe(Buffer.from(some(100).subarray(10, 21)).toString('base64'));
});

test('a file of 20 MB is added in an older browser as in a new one', async () => {
  const bytes = some(20 * 1024 * 1024);
  const file = new File([bytes], 'harbour.pdf');
  const now = await fileBase64(file);
  older();
  const before = await fileBase64(file);
  expect(before === now && before.length === Math.ceil(bytes.length / 3) * 4).toBe(true);
  expect(Buffer.from(before, 'base64').equals(Buffer.from(bytes))).toBe(true);
}, 30_000);
