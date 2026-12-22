// generation-randomness.test.ts replaces node:crypto with a recording wrapper for its own
// tests. Run after it in the same `bun test` process, a later file sees the real module:
// a test that sets fixed bytes there must never make removal ids or generations
// elsewhere constant.
import { expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { newGeneration } from '../src/secrets/generations';

test('after generation-randomness, node:crypto is the real module, not its test wrapper', () => {
  expect(String(randomBytes)).not.toContain('sizes.push');
  const made = new Set(Array.from({ length: 100 }, () => newGeneration()));
  expect(made.size).toBe(100);
});
