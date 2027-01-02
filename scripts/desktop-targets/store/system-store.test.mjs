import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { guardStore, NoSystemStore } from './system-store.ts';

function fake(platform = 'linux') {
  const state = {
    available: true,
    asyncAvailable: true,
    backend: 'gnome_libsecret',
    locked: false,
    loseAfterEncrypt: false,
    sealed: 0,
    tag: platform === 'linux' ? 'v11' : '',
  };
  const guard = guardStore(
    {
      platform,
      isAvailable: () => state.available,
      isAsyncAvailable: async () => state.asyncAvailable,
      backend: () => state.backend,
      async encrypt(text) {
        if (state.locked) throw new Error('Locked');
        state.sealed += 1;
        if (state.loseAfterEncrypt) state.asyncAvailable = false;
        return Buffer.from(text && state.tag + text);
      },
      async decrypt(sealed) {
        if (state.locked) throw new Error('Locked');
        return { result: sealed.toString().replace(/^v1[01]/u, '') };
      },
    },
    () => 'probe'
  );
  return { state, guard };
}

function folder(t) {
  const data = mkdtempSync(join(tmpdir(), 'store-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  return data;
}

test('without a store nothing is admitted and nothing is sealed', async (t) => {
  for (const change of [
    { asyncAvailable: false },
    { backend: 'basic_text' },
    { backend: 'unknown' },
  ]) {
    const { state, guard } = fake();
    Object.assign(state, change);
    const data = folder(t);
    assert.equal(await guard.admit(data), false);
    assert.throws(() => guard.require(), NoSystemStore);
    await assert.rejects(guard.keychain.encryptStringAsync('secret'));
    assert.equal(state.sealed, 0);
    assert.equal(existsSync(join(data, 'kept-by-system-store')), false);
  }
  const windows = fake('win32');
  windows.state.available = false;
  assert.equal(await windows.guard.admit(folder(t)), false);
  const linux = fake();
  linux.state.available = false;
  assert.equal(
    await linux.guard.admit(folder(t)),
    true,
    'Linux never asks the question that stops the app'
  );
  const { guard } = fake('freebsd');
  assert.equal(await guard.admit(folder(t)), false);
});

test('a sealing key that everybody has is no store', async (t) => {
  const { state, guard } = fake();
  state.tag = 'v10';
  const data = folder(t);
  assert.equal(await guard.admit(data), false);
  assert.equal(existsSync(join(data, 'kept-by-system-store')), false);
  assert.throws(() => guard.require(), NoSystemStore);
  await assert.rejects(
    guard.keychain.encryptStringAsync('secret'),
    NoSystemStore
  );
  await assert.rejects(
    guard.keychain.decryptStringAsync(Buffer.from('v10secret')),
    NoSystemStore
  );
  state.tag = 'v11';
  assert.equal(await guard.admit(data), true);
  const sealed = await guard.keychain.encryptStringAsync('secret');
  assert.equal(
    (await guard.keychain.decryptStringAsync(sealed)).result,
    'secret'
  );
  const empty = await guard.keychain.encryptStringAsync('');
  assert.equal((await guard.keychain.decryptStringAsync(empty)).result, '');
});

test('a locked store is not admitted', async (t) => {
  const { state, guard } = fake();
  state.locked = true;
  assert.equal(await guard.admit(folder(t)), false);
  assert.throws(() => guard.require(), NoSystemStore);
});

test('a store that fails halfway hands out nothing', async (t) => {
  const { state, guard } = fake();
  assert.equal(await guard.admit(folder(t)), true);
  guard.require();
  state.loseAfterEncrypt = true;
  await assert.rejects(
    guard.keychain.encryptStringAsync('secret'),
    NoSystemStore
  );
  state.backend = 'basic_text';
  assert.throws(() => guard.require(), NoSystemStore);
  await assert.rejects(guard.keychain.decryptStringAsync(Buffer.from('x')));
});

test('every account is checked, also after the first one', async (t) => {
  const { state, guard } = fake();
  assert.equal(await guard.admit(folder(t)), true);
  const opened = [];
  const open = (partition) => {
    guard.require();
    opened.push(partition);
  };
  open('persist:one');
  state.backend = 'basic_text';
  assert.throws(() => open('persist:two'), NoSystemStore);
  state.backend = 'kwallet6';
  assert.throws(() => open('persist:two'), NoSystemStore);
  state.backend = 'gnome_libsecret';
  open('persist:two');
  assert.deepEqual(opened, ['persist:one', 'persist:two']);
});

test('cookies that no run with a store wrote are removed once', async (t) => {
  const data = folder(t);
  const account = join(data, 'Partitions', 'one', 'Network');
  mkdirSync(account, { recursive: true });
  const cookies = join(account, 'Cookies');
  const other = join(account, 'Preferences');
  writeFileSync(cookies, 'v10 made up');
  writeFileSync(other, 'kept');

  const without = fake();
  without.state.backend = 'basic_text';
  assert.equal(await without.guard.admit(data), false);
  assert.equal(existsSync(cookies), true, 'Nothing changes without a store');

  assert.equal(await fake().guard.admit(data), true);
  assert.equal(existsSync(cookies), false);
  assert.equal(existsSync(other), true);

  writeFileSync(cookies, 'v11 made up');
  assert.equal(await fake('win32').guard.admit(data), true);
  assert.equal(existsSync(cookies), true);
});
