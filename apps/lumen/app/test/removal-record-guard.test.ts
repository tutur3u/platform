// The record of removals checks that its folder is still the one at the path while it
// holds the record's lock, before it reads or writes the record, on every change. A
// check made before the lock passes and the folder can then be replaced while the
// change waits for the lock; a check made after the write has already written into
// the folder now at the path.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PendingRemovals } from '../src/secrets/pending-removals';
import { temporaryHome } from './helpers';

const ACCOUNT = '0123456789abcdef:openai:fedcba9876543210';

let temporary: ReturnType<typeof temporaryHome>;
let record: string;
beforeEach(() => {
  temporary = temporaryHome();
  record = join(temporary.home, 'key-removals.json');
});
afterEach(() => temporary.cleanup());

const read = () => (existsSync(record) ? readFileSync(record, 'utf8') : null);

test('every change checks the folder while it holds the record lock and before it writes the record', async () => {
  const seen: { locked: boolean; record: string | null }[] = [];
  const pending = new PendingRemovals(temporary.home, {}, () => {
    seen.push({ locked: existsSync(`${record}.lock`), record: read() });
  });

  const id = await pending.begin('openai', ACCOUNT);
  const begun = read();
  await pending.markFileDone('openai', id);
  const marked = read();
  await pending.finish('openai', id);

  expect(begun).not.toBeNull();
  expect(marked).not.toBe(begun);
  expect(seen).toEqual([
    { locked: true, record: null },
    { locked: true, record: begun },
    { locked: true, record: marked },
  ]);
  expect(existsSync(`${record}.lock`)).toBe(false);
});

test('a folder that is no longer the one opened stops the change before the record is read', async () => {
  // A damaged record would refuse the change when read; the folder check comes first.
  writeFileSync(record, 'not json', { mode: 0o600 });
  const replaced = new Error('folder replaced');
  const pending = new PendingRemovals(temporary.home, {}, () => {
    throw replaced;
  });

  await expect(pending.begin('openai', ACCOUNT)).rejects.toBe(replaced);
  expect(read()).toBe('not json');
  expect(existsSync(`${record}.lock`)).toBe(false);
});
