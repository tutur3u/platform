import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { type PersonalOptions, personalVal } from '../src/main/val/personal.ts';
import { fakeCrypto } from './val-help.ts';

const OLD = 'made-up-old';
const NEW = 'made-up-new';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'val-saving-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const encryption = fakeCrypto('saving');
  const say: Pick<PersonalOptions, 'admit' | 'prepare' | 'enter'> = {
    admit: async () => true,
    prepare: async () => true,
    enter: async () => Buffer.from(NEW),
  };
  const val = personalVal(join(root, 'account.key'), {
    encryption,
    allowed: () => true,
    admit: () => say.admit(),
    prepare: (folder) => say.prepare(folder),
    enter: (...asked) => say.enter(...asked),
  });
  t.after(() => val.stop());
  val.follow(null, 0);
  const enroll = (replace?: string) => {
    const session = val.api.session();
    assert.ok(session);
    return val.api.enrollNative({
      parent: {} as never,
      session,
      destination: 'val.rmit.edu.au',
      signal: new AbortController().signal,
      current: () => true,
      ...(replace && { replace }),
    });
  };
  /** The key that is saved now, as its file has it. */
  const saved = async () => {
    const { valSlot } = await import('../src/main/val/slot.ts');
    const key = await valSlot(join(root, 'local.key'), encryption).open(
      'val-signed-out-local'
    );
    return key?.toString() ?? null;
  };
  const files = () => readdirSync(root);
  return { say, enroll, saved, files, root, encryption };
}
/** Like the real window: it closes without a key when it is told to. */
const untilClosed: PersonalOptions['enter'] = (_parent, signal) =>
  new Promise((done) => {
    if (signal.aborted) done(null);
    else signal.addEventListener('abort', () => done(null), { once: true });
  });

test('a no while the person types closes the window and saves nothing', async (t) => {
  const { say, enroll, files } = fixture(t);
  say.enter = untilClosed;
  say.admit = async () => false;
  assert.equal(await enroll(), 'save-engine');
  say.admit = async () => true;
  say.prepare = async () => false;
  assert.equal(await enroll(), 'save-backups');
  say.prepare = () => Promise.reject(new Error('no answer'));
  assert.equal(await enroll(), 'save-backups');
  assert.deepEqual(files(), []);
});

test('a no after the key was typed saves nothing and keeps the old key', async (t) => {
  const { say, enroll, saved } = fixture(t);
  say.enter = async () => Buffer.from(OLD);
  assert.equal(await enroll(), 'saved');
  say.enter = async () => Buffer.from(NEW);
  // The answer about the backups comes only once somebody has typed.
  say.prepare = async () => {
    await new Promise((done) => setTimeout(done, 20));
    return false;
  };
  assert.equal(await enroll('default'), 'save-backups');
  assert.equal(await saved(), OLD);
  say.prepare = async () => true;
  let asked = 0;
  say.admit = async () => ++asked === 1;
  assert.equal(await enroll('default'), 'save-engine');
  assert.equal(asked, 2);
  assert.equal(await saved(), OLD);
  say.admit = async () => true;
  assert.equal(await enroll('default'), 'saved');
  assert.equal(await saved(), NEW);
});

test('a refusal of the keychain says so and keeps the old key', async (t) => {
  const { say, enroll, saved, encryption, files } = fixture(t);
  say.enter = async () => Buffer.from(OLD);
  assert.equal(await enroll(), 'saved');
  say.enter = async () => Buffer.from(NEW);
  const before = files();
  encryption.encryptStringAsync = async () => {
    throw new Error('The keychain says no');
  };
  assert.equal(await enroll('default'), 'save-keychain');
  assert.equal(await saved(), OLD);
  assert.deepEqual(files(), before);
});

test('a file that came meanwhile is never called saved', async (t) => {
  const { enroll, encryption, root } = fixture(t);
  const { encryptStringAsync } = encryption;
  encryption.encryptStringAsync = async (clear) => {
    writeFileSync(join(root, 'local.key'), 'another', { mode: 0o600 });
    return encryptStringAsync(clear);
  };
  assert.equal(await enroll(), 'unknown');
});
