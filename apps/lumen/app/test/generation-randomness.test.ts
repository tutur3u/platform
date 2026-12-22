// A key's generation is 64 bits from the system's cryptographic random source, so no
// two saves, from this folder or a restored copy of it, can name the same keychain
// account: a guessable or repeating generation would let a removal of one save's key
// delete a key saved later under the same account.
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import * as crypto from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

// Every call goes to the real function; the test only records the sizes asked for and,
// while `fixed` is set, answers with known bytes to see that they are what is used. A
// module mock lasts for the whole `bun test` process and `mock.restore()` does not undo
// it, so the real module is put back once this file is done.
const real = { ...crypto };
const realRandomBytes = crypto.randomBytes;
const putBackRealCrypto = () => mock.module('node:crypto', () => real);
const sizes: number[] = [];
let fixed: Buffer | null = null;
mock.module('node:crypto', () => ({
  ...crypto,
  randomBytes: (size: number, ...rest: unknown[]) => {
    sizes.push(size);
    if (fixed && rest.length === 0) return Buffer.from(fixed);
    return (realRandomBytes as (...args: unknown[]) => Buffer)(size, ...rest);
  },
}));
const { GENERATION, newGeneration } = await import('../src/secrets/generations');

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
  sizes.length = 0;
  fixed = null;
});
afterEach(() => {
  fixed = null;
  temporary.cleanup();
});
afterAll(() => {
  fixed = null;
  putBackRealCrypto();
});

test('a generation is the hex of 8 bytes from the cryptographic random source', () => {
  fixed = Buffer.from([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
  expect(newGeneration()).toBe('0123456789abcdef');
  expect(sizes).toEqual([8]);
});

test('generations are 16 hex characters and do not repeat', () => {
  const made = Array.from({ length: 10_000 }, () => newGeneration());
  expect(made.every((generation) => GENERATION.test(generation))).toBe(true);
  expect(new Set(made).size).toBe(made.length);
});

test('two saves of a key store it under two different generations', async () => {
  const data = join(temporary.home, 'data');
  mkdirSync(data, { mode: 0o700 });
  const keychain = memoryKeychain();
  const store = new SecretStore(data, keychain, SECRETS, { waitMs: 200 });
  const generations: string[] = [];
  for (const value of [canaryKey(), canaryKey()]) {
    await store.set('openai', value);
    const account = [...keychain.entries].find(([, held]) => held === value)?.[0] ?? '';
    const parts = account.split(':');
    expect(parts).toHaveLength(3);
    generations.push(parts[2] ?? '');
  }
  expect(generations.every((generation) => GENERATION.test(generation))).toBe(true);
  expect(generations[0]).not.toBe(generations[1]);
});

test('once this file is done, node:crypto is the real module again', async () => {
  putBackRealCrypto();
  const after = await import('node:crypto');
  expect(after.randomBytes).toBe(realRandomBytes);
  fixed = Buffer.alloc(8);
  sizes.length = 0;
  expect(newGeneration()).not.toBe('0000000000000000');
  expect(sizes).toEqual([]);
});
