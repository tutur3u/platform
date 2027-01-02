import assert from 'node:assert/strict';
import fs, {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FIRST, valKeyring } from '../src/main/val/keyring.ts';
import { valSlot } from '../src/main/val/slot.ts';
import { fakeCrypto } from './val-help.ts';

const ME = 'a-made-up-person';
const always = () => true;
const key = (name: string) => Buffer.from(`made-up-${name}`);

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'val-keyring-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'owner.key');
  const crypto = fakeCrypto('keyring');
  /** As after a restart: nothing is known but the files. */
  const open = () => valKeyring(path, crypto);
  const read = async (ring: ReturnType<typeof open>, id?: string) =>
    (await ring.open(ME, id))?.toString() ?? null;
  const add = (ring: ReturnType<typeof open>, name: string) =>
    ring.save(ME, key(name), always, { label: name });
  /** The id of the key with this name. */
  const idOf = (ring: ReturnType<typeof open>, name: string) => {
    const found = ring.list(ME).keys.find(({ label }) => label === name);
    assert.ok(found, name);
    return found.id;
  };
  return { root, path, crypto, open, read, add, idOf };
}

test('the key that was there before is the first one, in use, and not written again', async (t) => {
  const { path, crypto, open, read } = fixture(t);
  assert.ok(await valSlot(path, crypto).save(ME, key('old'), always));
  writeFileSync(`${path}.models`, 'the names of its models', { mode: 0o600 });
  const before = [readFileSync(path, 'hex'), statSync(path).mtimeMs];

  const ring = open();
  const first = { id: FIRST, label: '', state: 'saved' };
  assert.deepEqual(ring.list(ME), { active: FIRST, keys: [first] });
  assert.equal(await read(ring), 'made-up-old');
  assert.equal(ring.modelsPath(FIRST), `${path}.models`);

  assert.equal(
    await ring.save(ME, key('new'), always, { label: 'Lab' }),
    'saved'
  );
  // One more key changes neither the file of the first one nor the choice.
  assert.deepEqual([readFileSync(path, 'hex'), statSync(path).mtimeMs], before);
  const { active, keys } = open().list(ME);
  assert.equal(active, FIRST);
  assert.deepEqual(
    keys.map(({ label }) => label),
    ['', 'Lab']
  );
  assert.equal(await read(open()), 'made-up-old');
});

test('keys are added, chosen, named and replaced, and stay so after a restart', async (t) => {
  const { open, read, add, idOf } = fixture(t);
  const ring = open();
  for (const name of ['One', 'Two', 'Three'])
    assert.equal(await add(ring, name), 'saved');
  assert.equal(await read(ring), 'made-up-One');
  const two = idOf(ring, 'Two');
  const turn = ring.generation();
  assert.equal(ring.use(ME, two), true);
  // What was on its way with the other key no longer counts.
  assert.notEqual(ring.generation(), turn);
  assert.equal(ring.rename(ME, two, 'Zwei'), true);
  assert.equal(ring.rename(ME, two, 'two\nlines'), false);
  const again = open();
  assert.equal(again.activeOf(ME), two);
  assert.equal(await read(again), 'made-up-Two');
  assert.deepEqual(
    again.list(ME).keys.map(({ label }) => label),
    ['One', 'Zwei', 'Three']
  );
  assert.equal(
    await again.save(ME, key('Four'), always, { replace: two }),
    'saved'
  );
  assert.equal(await read(again), 'made-up-Four');
  assert.equal(again.list(ME).keys[1]?.label, 'Zwei');
  assert.equal(again.use(ME, '0123abcd'), false);
  assert.equal(again.activeOf(ME), two);
});

test('the same key is not added twice, also not in the place of another', async (t) => {
  const { root, open, add, idOf } = fixture(t);
  const ring = open();
  await add(ring, 'One');
  await add(ring, 'Two');
  const before = readdirSync(root).sort();
  const other = idOf(ring, 'Two');
  assert.equal(await ring.save(ME, key('One'), always, { label: 'X' }), 'same');
  assert.equal(
    await ring.save(ME, key('One'), always, { replace: other }),
    'same'
  );
  assert.deepEqual(readdirSync(root).sort(), before);
});

test('without the key in use, no other one is used by itself', async (t) => {
  const { root, open, read, add, idOf } = fixture(t);
  const ring = open();
  await add(ring, 'One');
  await add(ring, 'Two');
  assert.equal(ring.remove(ME, FIRST), true);
  for (const one of [ring, open()]) {
    assert.equal(one.activeOf(ME), null);
    assert.equal(await read(one), null);
    assert.equal(one.list(ME).keys.length, 1);
    assert.equal(one.state(ME), 'present');
  }
  // The last one leaves nothing behind.
  assert.equal(ring.remove(ME, idOf(ring, 'Two')), true);
  assert.deepEqual(readdirSync(root), []);
  assert.equal(ring.exists(), false);
});

test('the last key left is not used by itself when the list is damaged or lost', async (t) => {
  const { path, open, read, add, idOf } = fixture(t);
  const ring = open();
  await add(ring, 'One');
  await add(ring, 'Two');
  const two = idOf(ring, 'Two');
  assert.equal(ring.remove(ME, FIRST), true);
  for (const text of ['', '{"owner":', null]) {
    if (text === null) rmSync(`${path}.list`);
    else writeFileSync(`${path}.list`, text);
    const again = open();
    assert.equal(again.activeOf(ME), null);
    assert.equal(await read(again), null);
    assert.deepEqual(
      again.list(ME).keys.map(({ id }) => id),
      [two]
    );
  }
  // The person can still choose it.
  assert.equal(open().use(ME, two), true);
  assert.equal(await read(open()), 'made-up-Two');
});

test('a list that is missing or damaged hides no key and chooses none', async (t) => {
  const { path, open, read, add } = fixture(t);
  await add(open(), 'One');
  await add(open(), 'Two');
  for (const text of [null, '', '{"owner":', '{"active":"default"}']) {
    if (text === null) rmSync(`${path}.list`);
    else writeFileSync(`${path}.list`, text);
    const ring = open();
    assert.equal(ring.list(ME).keys.length, 2);
    assert.equal(ring.activeOf(ME), null);
    assert.equal(ring.use(ME, FIRST), true);
    assert.equal(await read(ring), 'made-up-One');
  }
});

test('whatever step a save ends at, every key and the choice are still there', async (t) => {
  // Each write that saving makes fails once, the way a full disk or the end
  // of the app would leave it.
  for (const step of ['writeFileSync', 'renameSync'] as const)
    for (const at of [1, 2, 3])
      for (const replaces of [false, true]) {
        const { open, read, add, idOf } = fixture(t);
        const ring = open();
        await add(ring, 'One');
        await add(ring, 'Two');
        ring.use(ME, idOf(ring, 'Two'));
        const used = ring.activeOf(ME);
        const real = fs[step] as (...given: unknown[]) => void;
        let seen = 0;
        const mock = t.mock.method(fs, step, (...given: unknown[]) => {
          seen += 1;
          if (seen >= at) throw new Error('It ends here');
          return real(...given);
        });
        // The modules took their own names of these, so tell them too.
        const { syncBuiltinESMExports } = await import('node:module');
        syncBuiltinESMExports();
        let result: string;
        try {
          result = await ring.save(ME, key('New'), always, {
            ...(replaces ? { replace: used ?? '' } : { label: 'New' }),
          });
        } finally {
          mock.mock.restore();
          syncBuiltinESMExports();
        }
        const where = `${step} ${at} ${replaces} ${result}`;
        const after = open();
        assert.equal(after.activeOf(ME), used, where);
        assert.equal(await read(after, FIRST), 'made-up-One', where);
        const now = await read(after);
        if (result === 'saved' && replaces) assert.equal(now, 'made-up-New');
        else assert.equal(now, 'made-up-Two', where);
        const all = await Promise.all(
          after.list(ME).keys.map(({ id }) => read(after, id))
        );
        // A yes is said only if the key is there, and a no only if it isn't.
        if (result === 'saved') assert.ok(all.includes('made-up-New'), where);
        if (result === 'no') assert.ok(!all.includes('made-up-New'), where);
      }
});

test('a disk that is full in the middle of a key leaves no part of it', async (t) => {
  const { syncBuiltinESMExports } = await import('node:module');
  for (const replaces of [false, true]) {
    const { root, path, open, read, add, idOf } = fixture(t);
    const ring = open();
    await add(ring, 'One');
    await add(ring, 'Two');
    const two = idOf(ring, 'Two');
    const before = readdirSync(root).sort();
    const real = fs.writeFileSync;
    let cut = 0;
    const mock = t.mock.method(
      fs,
      'writeFileSync',
      (file: string, data: string | Buffer, options: fs.WriteFileOptions) => {
        if (file.startsWith(`${path}.list`)) return real(file, data, options);
        cut += 1;
        real(file, data.slice(0, 50), options);
        throw Object.assign(new Error('Full'), { code: 'ENOSPC' });
      }
    );
    syncBuiltinESMExports();
    try {
      const options = replaces ? { replace: two } : { label: 'New' };
      assert.equal(await ring.save(ME, key('New'), always, options), 'no');
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(cut, 1);
    assert.deepEqual(readdirSync(root).sort(), before);
    const after = open();
    assert.ok(after.list(ME).keys.every(({ state }) => state === 'saved'));
    assert.equal(await read(after), 'made-up-One');
    assert.equal(await read(after, two), 'made-up-Two');
  }
});

test('a new key that a crash left beside its place goes with the others', async (t) => {
  const { root, path, open, add } = fixture(t);
  const leave = () => {
    for (const name of ['next', '0123abcd.next'])
      writeFileSync(`${path}.${name}`, 'left by a crash');
  };
  const ring = open();
  await add(ring, 'One');
  leave();
  assert.equal(ring.list(ME).keys.length, 1);
  assert.equal(ring.removeAll(), true);
  assert.deepEqual(readdirSync(root), []);
  leave();
  assert.equal(open().settle('another'), true);
  assert.deepEqual(readdirSync(root), []);
});

test('another account finds no key, no name and no choice', async (t) => {
  const { root, open, add } = fixture(t);
  const ring = open();
  await add(ring, 'One');
  await add(ring, 'Two');
  assert.equal(ring.settle(null), true);
  assert.equal(ring.settle(ME), true);
  assert.equal(ring.list(ME).keys.length, 2);
  assert.equal(ring.settle('another'), true);
  assert.deepEqual(readdirSync(root), []);
  assert.deepEqual(ring.list('another'), { active: null, keys: [] });
});

test('removing everything leaves nothing, and a list names no part of a key', async (t) => {
  const { root, path, open, add } = fixture(t);
  const ring = open();
  await add(ring, 'One');
  await add(ring, 'Two');
  const list = readFileSync(`${path}.list`, 'utf8');
  assert.ok(!list.includes('made-up'));
  assert.ok(!list.includes(ME));
  assert.equal(statSync(`${path}.list`).mode & 0o777, 0o600);
  assert.equal(ring.removeAll(), true);
  assert.deepEqual(readdirSync(root), []);
  assert.equal(existsSync(path), false);
});
