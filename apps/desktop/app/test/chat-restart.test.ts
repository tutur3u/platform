import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { KeptText } from '../src/main/chat/kept-text.ts';
import { restartFile } from '../src/main/chat/restart.ts';
import { CHAT, OTHER, PROJECT } from './chat-help.ts';

// Synthetic fixture only. No OS keychain or signed-in session.
function fixture(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'chat-restart-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const secret = randomBytes(32);
  const state = {
    person: null as string | null | undefined,
    open: true,
    refuse: false,
    reads: 0,
  };
  const file = restartFile(folder, {
    seal(text) {
      if (state.refuse) throw new Error('Unavailable');
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', secret, iv);
      const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    open(bytes) {
      state.reads++;
      const d = createDecipheriv('aes-256-gcm', secret, bytes.subarray(0, 12));
      d.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([
        d.update(bytes.subarray(28)),
        d.final(),
      ]).toString();
    },
  });
  const start = () =>
    new KeptText({
      person: () => state.person,
      isOpen: () => state.open,
      restart: file,
    });
  return { state, start, folder, file };
}

test('offline restart restores held and following words as edits only, separated by project and chat', async (t) => {
  const { start, folder } = fixture(t);
  const one = start();
  const { whose } = await one.read(PROJECT, null);
  const words = 'Synthetic pending question\n\nNext edit';
  await one.keep(whose, PROJECT, null, words);
  await one.keep(whose, OTHER, CHAT, 'Other project');
  await one.keep(whose, PROJECT, CHAT, 'Existing thread');
  assert.equal(readdirSync(folder).length, 1);
  for (const name of readdirSync(folder)) {
    const bytes = readFileSync(join(folder, name));
    for (const value of [PROJECT, CHAT, words, 'Other project'])
      assert.equal(bytes.includes(value), false);
  }
  const two = start();
  const fresh = await two.read(PROJECT, null);
  assert.equal(fresh.text, words);
  assert.notEqual(fresh.whose, whose);
  await assert.rejects(two.keep(whose, PROJECT, null, 'Late'), {
    message: 'other_account',
  });
  assert.equal((await two.read(OTHER, CHAT)).text, 'Other project');
  assert.equal((await two.read(PROJECT, CHAT)).text, 'Existing thread');
  two.taken(
    fresh.whose,
    { project: PROJECT, chat: OTHER },
    'Synthetic pending question',
    true
  );
  await two.forgetChat(PROJECT, CHAT);
  await two.keep(fresh.whose, PROJECT, CHAT, 'Late');
  const three = start();
  assert.equal((await three.read(PROJECT, null)).text, 'Next edit');
  assert.equal((await three.read(PROJECT, CHAT)).text, '');
  assert.equal((await three.read(OTHER, CHAT)).text, 'Other project');
});

test('locked or unresolved reads cannot decrypt, logout cannot resurrect an account', async (t) => {
  const { start, state } = fixture(t);
  const one = start();
  await one.keep(
    (await one.read(PROJECT, null)).whose,
    PROJECT,
    null,
    'Offline'
  );
  state.person = 'anna';
  one.follow();
  await one.keep(
    (await one.read(PROJECT, null)).whose,
    PROJECT,
    null,
    'Account text'
  );
  const two = start();
  const before = state.reads;
  state.open = false;
  two.follow();
  await assert.rejects(two.read(PROJECT, null), { message: 'locked' });
  state.open = true;
  state.person = undefined;
  await assert.rejects(two.read(PROJECT, null), { message: 'no_account' });
  assert.equal(state.reads, before);
  state.person = 'anna';
  const restored = await two.read(PROJECT, null);
  assert.equal(restored.text, 'Account text');
  state.person = 'binh';
  two.follow();
  assert.equal((await two.read(PROJECT, null)).text, '');
  await assert.rejects(two.keep(restored.whose, PROJECT, null, 'Late'), {
    message: 'other_account',
  });
  state.person = null;
  two.follow();
  assert.equal((await start().read(PROJECT, null)).text, 'Offline');
  state.person = 'anna';
  assert.equal((await start().read(PROJECT, null)).text, '');
});

test('failed protection leaves edits in memory, reports failure, and never restores the old value', async (t) => {
  const { start, state } = fixture(t);
  const one = start();
  const { whose } = await one.read(PROJECT, null);
  await one.keep(whose, PROJECT, null, 'Old');
  state.refuse = true;
  assert.equal(await one.keep(whose, PROJECT, null, 'Replacement'), false);
  assert.equal((await one.read(PROJECT, null)).text, 'Replacement');
  assert.equal((await start().read(PROJECT, null)).text, '');
  state.refuse = false;
  assert.equal(await one.keep(whose, PROJECT, null, 'Replacement'), true);
  assert.equal((await start().read(PROJECT, null)).text, 'Replacement');
  await one.keep(whose, PROJECT, null, '');
  assert.equal((await start().read(PROJECT, null)).text, '');
});

test('a damaged or duplicate snapshot is put aside in full', async (t) => {
  const { file, folder, start } = fixture(t);
  const entry = {
    person: '',
    project: PROJECT,
    chat: CHAT,
    text: 'Never partially restored',
  };
  file.save(JSON.stringify([entry, entry]));
  const first = await start().read(PROJECT, CHAT);
  assert.equal(first.text, '');
  assert.equal(first.aside, true);
  file.save(JSON.stringify([entry]));
  const name = readdirSync(folder).find((name) => !name.endsWith('.aside'));
  assert.ok(name);
  writeFileSync(join(folder, name), randomBytes(64));
  const second = await start().read(PROJECT, CHAT);
  assert.equal(second.text, '');
  assert.equal(second.aside, true);
  assert.equal(
    readdirSync(folder).filter((name) => name.endsWith('.aside')).length,
    2
  );
});

test('sign-out before the first unlock never reopens the signed-out snapshot', async (t) => {
  const { start, state } = fixture(t);
  state.person = 'anna';
  const one = start();
  await one.keep(
    (await one.read(PROJECT, CHAT)).whose,
    PROJECT,
    CHAT,
    'Account'
  );
  const two = start();
  const reads = state.reads;
  state.open = false;
  two.follow();
  state.person = null;
  two.follow();
  assert.equal(state.reads, reads);
  state.open = true;
  state.person = 'anna';
  assert.equal((await start().read(PROJECT, CHAT)).text, '');
});

test('a provider returning the plain input never reaches disk', async (t) => {
  const { folder } = fixture(t);
  const file = restartFile(folder, {
    seal: (text) => Buffer.from(text),
    open: (bytes) => bytes.toString(),
  });
  assert.throws(() => file.save('Only an edit'));
  assert.deepEqual(readdirSync(folder), []);
});

test('a snapshot behind a link or open to others is never decrypted', (t) => {
  const { file, folder, state } = fixture(t);
  file.save('[]');
  const path = join(folder, String(readdirSync(folder)[0]));
  assert.equal(file.read(), '[]');
  const reads = state.reads;
  chmodSync(path, 0o640);
  assert.throws(() => file.read(), { message: 'Invalid draft file' });
  chmodSync(path, 0o600);
  renameSync(path, path + '.other');
  symlinkSync(path + '.other', path);
  assert.throws(() => file.read(), { code: 'ELOOP' });
  assert.equal(state.reads, reads);
});
