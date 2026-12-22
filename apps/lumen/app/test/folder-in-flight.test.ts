// A key operation that waits on the keychain can outlast the data folder at its
// path: the folder is moved aside and another one is put there. When the wait ends,
// the operation stops with `data_folder_changed` and touches nothing in the folder
// now at the path: not its key file, not its record of removals, not its keys.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import { type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let data: string;
beforeEach(() => {
  temporary = temporaryHome();
  data = join(temporary.home, 'data');
  mkdirSync(data, { mode: 0o700 });
});
afterEach(() => temporary.cleanup());

/** A keychain whose deletes can fail, or wait until released. */
function heldKeychain() {
  const entries = new Map<string, string>();
  const mode = { delete: 'ok' as 'ok' | 'fail' | 'hold' };
  let release = () => {};
  let started = () => {};
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const keychain: Keychain = {
    get: async ({ name }) => entries.get(name) ?? null,
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => {
      if (mode.delete === 'fail') throw new Error('keychain refused');
      if (mode.delete === 'hold') {
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        started();
        await held;
      }
      return entries.delete(name);
    },
  };
  return { keychain, entries, mode, waiting, release: () => release() };
}

let box: ReturnType<typeof heldKeychain>;
beforeEach(() => {
  box = heldKeychain();
});
const open = (dir = data) => new SecretStore(dir, box.keychain, SECRETS, { waitMs: 2_000 });
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error) => (error instanceof LumenError ? error.code : String(error))
  );

/** `openai` saved, then a removal of it left waiting; the next keychain delete is held. */
async function waitingRemovalThenHold() {
  await open().set('openai', canaryKey());
  box.mode.delete = 'fail';
  expect(await codeOf(open().delete('openai'))).toBe('keychain_unavailable');
  box.mode.delete = 'hold';
}

/**
 * A folder using the key file, holding `openai`, made at another path beforehand (its own
 * key changes take its own lock), and a step that moves the data folder aside and puts it there.
 */
async function fileFolder(key: string) {
  const staged = join(temporary.home, 'staged');
  mkdirSync(staged, { mode: 0o700 });
  const replacement = open(staged);
  await replacement.useFile();
  await replacement.set('openai', key);
  return () => {
    renameSync(data, join(temporary.home, 'aside'));
    renameSync(staged, data);
  };
}

describe('a key operation waiting on the keychain while the folder is replaced', () => {
  test('a save stops, and writes nothing into the folder now at the path', async () => {
    await waitingRemovalThenHold();
    const theirs = canaryKey();
    const replace = await fileFolder(theirs);
    const saved = canaryKey();
    const saving = codeOf(open().set('openai', saved));
    await box.waiting;
    replace();
    box.release();
    expect(await saving).toBe('data_folder_changed');
    expect(JSON.parse(readFileSync(join(data, 'secrets.json'), 'utf8'))).toEqual({ openai: theirs });
    expect(existsSync(join(data, 'key-removals.json'))).toBe(false);
    expect([...box.entries.values()]).not.toContain(saved);
  });

  test('a read stops instead of returning a key of the folder now at the path', async () => {
    await waitingRemovalThenHold();
    const replace = await fileFolder(canaryKey());
    const reading = codeOf(open().get('openai'));
    await box.waiting;
    replace();
    box.release();
    expect(await reading).toBe('data_folder_changed');
    expect(existsSync(join(data, 'key-removals.json'))).toBe(false);
  });

  test('a removal stops before it writes into the folder now at the path', async () => {
    await open().set('openai', canaryKey());
    const theirs = canaryKey();
    const replace = await fileFolder(theirs);
    box.mode.delete = 'hold';
    const removing = codeOf(open().delete('openai'));
    await box.waiting;
    replace();
    box.release();
    expect(await removing).toBe('data_folder_changed');
    expect(JSON.parse(readFileSync(join(data, 'secrets.json'), 'utf8'))).toEqual({ openai: theirs });
    expect(existsSync(join(data, 'key-removals.json'))).toBe(false);
  });
});

describe('a key change waiting for the lock while the folder is replaced', () => {
  test('stops once it holds the lock, and writes nothing into the folder now at the path', async () => {
    await open().set('openai', canaryKey());
    const theirs = canaryKey();
    const replace = await fileFolder(theirs);
    // A removal holds the lock while its keychain delete waits.
    box.mode.delete = 'hold';
    const removing = codeOf(open().delete('openai'));
    await box.waiting;
    // A save finds the lock taken. At its first pause the folder is replaced and the removal goes
    // on, so the save takes the lock of the folder now at the path.
    let replaced = false;
    const saved = canaryKey();
    const saving = codeOf(
      new SecretStore(data, box.keychain, SECRETS, {
        waitMs: 2_000,
        sleepAsync: async (ms) => {
          if (!replaced) {
            replaced = true;
            replace();
            box.release();
          }
          await Bun.sleep(ms);
        },
      }).set('google', saved)
    );
    expect(await saving).toBe('data_folder_changed');
    expect(replaced).toBe(true);
    expect(await removing).toBe('data_folder_changed');
    expect(JSON.parse(readFileSync(join(data, 'secrets.json'), 'utf8'))).toEqual({ openai: theirs });
    expect(existsSync(join(data, 'key-removals.json'))).toBe(false);
    expect([...box.entries.values()]).not.toContain(saved);
  });
});
