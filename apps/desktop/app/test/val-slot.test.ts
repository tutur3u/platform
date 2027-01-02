import { prepareSlotFolder } from '../src/main/val/private-folder.ts';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs, {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { keptModels } from '../src/main/val/kept-models.ts';
import { modelsOf, valSlot } from '../src/main/val/slot.ts';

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

test('a file that appears while a key is written is not overwritten', async (t) => {
  const { open, path } = fixture(t);
  const slot = open();
  const { linkSync: real } = fs;
  const mock = t.mock.method(fs, 'linkSync', (from: string, to: string) => {
    writeFileSync(to, 'of somebody else', { mode: 0o600 });
    return real(from, to);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(
      await slot.save('one', Buffer.from('late'), () => true),
      false
    );
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(path, 'utf8'), 'of somebody else');
  assert.deepEqual(readdirSync(dirname(path)), ['slot']);
});

test('a new key takes the place of the old one in one step, or not at all', async (t) => {
  const { open, path, fake } = fixture(t);
  const slot = open();
  const save = (key: string, replace?: boolean, isCurrent = () => true) =>
    slot.save('one', Buffer.from(key), isCurrent, replace);
  assert.equal(await save('nothing-here', true), false);
  assert.ok(await save('old'));
  const seal = slot.seal();
  assert.ok(seal);
  assert.equal(await save('without-a-word'), false);
  // Every way to fail leaves the old key, and no other file beside it.
  assert.equal(await save('late', true, () => false), false);
  const { encryptStringAsync } = fake;
  fake.encryptStringAsync = async () => {
    throw new Error('The keychain says no');
  };
  assert.equal(await save('refused', true), false);
  fake.encryptStringAsync = encryptStringAsync;
  assert.equal((await slot.open('one'))?.toString(), 'old');
  assert.equal(slot.seal(), seal);
  assert.ok(await save('new', true));
  assert.equal((await slot.open('one'))?.toString(), 'new');
  assert.notEqual(slot.seal(), seal);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(path)), ['slot']);
});

test('the list of models belongs to one saved key and goes with it', async (t) => {
  const { open, path } = fixture(t);
  const slot = open();
  const list = keptModels(modelsOf(path));
  list.write(slot.seal(), ['a']);
  assert.equal(existsSync(modelsOf(path)), false);
  assert.ok(await slot.save('one', Buffer.from('old'), () => true));
  list.write(slot.seal(), ['small', 'large']);
  assert.deepEqual(list.read(slot.seal()), ['small', 'large']);
  assert.equal(statSync(modelsOf(path)).mode & 0o777, 0o600);
  assert.equal(readFileSync(modelsOf(path), 'utf8').includes('old'), false);
  // Another key has another list, and an empty one is none.
  assert.ok(await slot.save('one', Buffer.from('new'), () => true, true));
  assert.equal(list.read(slot.seal()), null);
  list.write(slot.seal(), []);
  assert.equal(list.read(slot.seal()), null);
  writeFileSync(modelsOf(path), '{');
  assert.equal(list.read(slot.seal()), null);
  assert.ok(slot.remove());
  assert.equal(existsSync(modelsOf(path)), false);
});

test('what a crash or a refusal leaves beside the key is cleared, and the key goes first', async (t) => {
  const { open, path } = fixture(t);
  const slot = open();
  const beside = `${path}.next`;
  const save = (key: string, replace?: boolean) =>
    slot.save('one', Buffer.from(key), () => true, replace);
  assert.ok(await save('old'));
  writeFileSync(beside, 'left by a crash');
  assert.ok(await save('new', true));
  assert.deepEqual(readdirSync(dirname(path)), ['slot']);
  // The new one can't be written, so the old one stays.
  mkdirSync(beside);
  assert.equal(await save('newer', true), false);
  assert.equal((await slot.open('one'))?.toString(), 'new');
  // Something is left, so it isn't called done. The key itself is gone.
  assert.equal(slot.remove(), false);
  assert.ok(!slot.exists());
  rmSync(beside, { recursive: true });
  writeFileSync(beside, 'left by a crash');
  assert.ok(slot.remove());
  assert.deepEqual(readdirSync(dirname(path)), []);
  // A key that can't be deleted keeps its list of models.
  mkdirSync(path);
  writeFileSync(modelsOf(path), '{}');
  assert.equal(slot.remove(), false);
  assert.ok(existsSync(modelsOf(path)));
});

test('a private directory requires backup exclusion before accepting a key', async (t) => {
  const { path } = fixture(t);
  assert.equal(
    await prepareSlotFolder(path, async () => {
      throw new Error('It is in the backups');
    }),
    false
  );
  assert.equal(
    await prepareSlotFolder(path, async (folder) => assert.equal(folder, path)),
    true
  );
  assert.equal(statSync(path).mode & 0o777, 0o700);
});
