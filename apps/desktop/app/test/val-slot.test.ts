import { prepareSlotFolder } from '../src/main/val/private-folder.ts';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chmodSync,
  closeSync,
  fstatSync,
  linkSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { valSlot } from '../src/main/val/slot.ts';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'val-slot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'slot');
  const fake = {
    isEncryptionAvailable: () => true,
    encryptStringAsync: async (text: string) => Buffer.from(text).reverse(),
    decryptStringAsync: async (sealed: Buffer) => ({
      result: Buffer.from(sealed).reverse().toString(),
    }),
  };
  return { path, fake, open: () => valSlot(path, fake) };
}
test('restart preserves one encrypted owner slot, missing identity retains it and another account deletes it', async (t) => {
  const { open, path } = fixture(t);
  const token = randomUUID();
  const input = Buffer.from(token);
  assert.ok(await open().save('one', input, () => true));
  assert.ok(input.every((n) => n === 0));
  const file = openSync(path, 'r');
  try {
    assert.equal(fstatSync(file).mode & 0o777, 0o600);
    assert.equal(readFileSync(file).includes(token), false);
  } finally {
    closeSync(file);
  }
  assert.equal((await open().open('one'))?.toString(), token);
  assert.equal(await open().open('two'), null);
  assert.ok(open().settle('two'));
  assert.ok(!open().exists());
  assert.ok(await open().save('two', Buffer.from(token), () => true));
  assert.ok(open().settle(null));
  assert.equal(open().exists(), true);
  assert.equal((await open().open('two'))?.toString(), token);
});
test('a link, a second name, a wider mode or a large file is refused', async (t) => {
  const { open, path } = fixture(t);
  const slot = open();
  assert.ok(await slot.save('one', Buffer.from(randomUUID()), () => true));
  assert.equal(slot.state('one'), 'present');
  const refused = async () => {
    assert.equal(slot.state('one'), 'damaged');
    assert.equal(await slot.open('one'), null);
  };

  const other = path + '.other';
  renameSync(path, other);
  symlinkSync(other, path);
  await refused();
  rmSync(path);
  linkSync(other, path);
  await refused();
  rmSync(other);
  assert.equal(slot.state('one'), 'present');

  chmodSync(path, 0o640);
  await refused();
  chmodSync(path, 0o600);
  assert.equal(slot.state('one'), 'present');
  // Its header and hash are right, so only its size speaks against it.
  const head = readFileSync(path).subarray(0, 71);
  const sealed = Buffer.alloc(32768, 1);
  const sum = createHash('sha256').update(sealed).digest();
  writeFileSync(path, Buffer.concat([head, sum, sealed]));
  await refused();
});
test('corruption cannot authorize a send or an overwrite and can be removed', async (t) => {
  const { open, path } = fixture(t);
  const slot = open();
  writeFileSync(path, 'invalid', { mode: 0o600 });
  assert.equal(slot.state('one'), 'damaged');
  assert.equal(await slot.open('one'), null);
  assert.equal(
    await slot.save('one', Buffer.from(randomUUID()), () => true),
    false
  );
  assert.ok(slot.remove());
  assert.equal(slot.state('one'), 'absent');
});
test('refusal, plaintext fallback and revoked saves leave no file', async (t) => {
  const { open, fake } = fixture(t);
  const slot = open();
  const save = () => slot.save('one', Buffer.from(randomUUID()), () => true);
  fake.isEncryptionAvailable = () => false;
  assert.equal(await save(), false);
  fake.isEncryptionAvailable = () => true;
  const pending = save();
  slot.remove();
  assert.equal(await pending, false);
  fake.encryptStringAsync = async (text) => Buffer.from(text);
  assert.equal(await save(), false);
  assert.ok(!slot.exists());
});

test('a private directory requires backup exclusion before accepting a key', async (t) => {
  const { path } = fixture(t);
  assert.equal(await prepareSlotFolder(path, async () => false), false);
  assert.equal(
    await prepareSlotFolder(path, async () => {
      throw new Error('refused');
    }),
    false
  );
  assert.equal(
    await prepareSlotFolder(path, async (folder) => folder === path),
    true
  );
  assert.equal(statSync(path).mode & 0o777, 0o700);
});
