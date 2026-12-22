// Each data folder keeps its own keychain entries, under `<homeId>:<name>`, so two
// data folders of one user account cannot read, replace, delete or complete the
// removal of each other's keys.
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { keysCommand } from '../src/cli-keys';
import { homeId, type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let homeA: string;
let homeB: string;
beforeEach(() => {
  temporary = temporaryHome();
  homeA = join(temporary.home, 'a');
  homeB = join(temporary.home, 'b');
  mkdirSync(homeA, { mode: 0o700 });
  mkdirSync(homeB, { mode: 0o700 });
});
afterEach(() => {
  mock.restore();
  temporary.cleanup();
});

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string };
  }
  throw new Error('expected a rejection');
}

/** One keychain shared by every data folder, as the system keychain is, whose deletes can be made to fail. */
function sharedKeychain() {
  const inner = memoryKeychain();
  const state = { failing: false, reads: [] as string[], deletes: [] as string[] };
  const keychain: Keychain = {
    get: async (query) => {
      state.reads.push(query.name);
      return inner.get(query);
    },
    set: inner.set,
    delete: async (query) => {
      if (state.failing) throw new Error('keychain unavailable');
      state.deletes.push(query.name);
      return inner.delete(query);
    },
  };
  return { keychain, state, entries: inner.entries };
}

describe('two data folders on one keychain', () => {
  test('a removal unfinished in one folder never deletes a key the other folder saved', async () => {
    const shared = sharedKeychain();
    const a = new SecretStore(homeA, shared.keychain);
    const b = new SecretStore(homeB, shared.keychain);
    const old = canaryKey();
    await a.set('openai', old);
    // B cannot read A's key.
    expect(await b.get('openai')).toBeNull();

    shared.state.failing = true;
    expect((await rejection(a.delete('openai'))).code).toBe('keychain_unavailable');
    expect((await rejection(a.get('openai'))).code).toBe('key_removal_pending');
    // B saves its own key under the same name while A's removal waits.
    const replacement = canaryKey();
    await b.set('openai', replacement);
    expect(await b.get('openai')).toBe(replacement);

    // A resumes its removal: only A's entry goes.
    shared.state.failing = false;
    expect(await a.get('openai')).toBeNull();
    expect(await b.get('openai')).toBe(replacement);
    expect([...shared.entries.values()]).toEqual([replacement]);
  });

  test('neither folder can replace or delete the other folder’s key', async () => {
    const shared = sharedKeychain();
    const a = new SecretStore(homeA, shared.keychain);
    const b = new SecretStore(homeB, shared.keychain);
    const keyA = canaryKey();
    const keyB = canaryKey();
    await a.set('google', keyA);
    await b.set('google', keyB);
    expect([await a.get('google'), await b.get('google')]).toEqual([keyA, keyB]);
    expect(await b.delete('google')).toEqual({ keychainChecked: true });
    expect([await a.get('google'), await b.get('google')]).toEqual([keyA, null]);
  });

  test('an entry without a data folder id is never read', async () => {
    const shared = sharedKeychain();
    shared.entries.set('openai', canaryKey());
    const a = new SecretStore(homeA, shared.keychain);
    expect(await a.get('openai')).toBeNull();
    expect((await a.status()).keys.find((key) => key.name === 'openai')?.set).toBe(false);
    expect(shared.state.reads.every((name) => name.startsWith(`${homeId(homeA)}:`))).toBe(true);
  });
});

describe('the data folder id', () => {
  test('is the first 16 hex digits of the hash of the real path, the same for every spelling of the folder', () => {
    expect(homeId(homeA)).toMatch(/^[0-9a-f]{16}$/);
    expect(homeId(homeA)).not.toBe(homeId(homeB));
    const link = join(temporary.home, 'link-to-a');
    symlinkSync(homeA, link);
    expect(homeId(link)).toBe(homeId(homeA));
    expect(homeId(join(homeB, '..', 'a'))).toBe(homeId(homeA));
    // Letter case, where the file system ignores it.
    const upper = join(temporary.home, 'A');
    if (existsSync(upper)) expect(homeId(upper)).toBe(homeId(homeA));
  });

  test('a folder reached through a link uses the same keychain entries', async () => {
    const shared = sharedKeychain();
    const link = join(temporary.home, 'link-to-a');
    symlinkSync(homeA, link);
    const key = canaryKey();
    await new SecretStore(homeA, shared.keychain).set('anthropic', key);
    expect(await new SecretStore(link, shared.keychain).get('anthropic')).toBe(key);
  });
});

/**
 * Folder A with a key in the shared keychain and a removal of it left waiting
 * (the keychain delete failed). Returns the keychain account and id it recorded.
 */
async function pendingRemovalInA(shared: ReturnType<typeof sharedKeychain>) {
  await new SecretStore(homeA, shared.keychain).set('openai', canaryKey());
  shared.state.failing = true;
  expect((await rejection(new SecretStore(homeA, shared.keychain).delete('openai'))).code).toBe('keychain_unavailable');
  shared.state.failing = false;
  const id = (await new SecretStore(homeA, shared.keychain).status()).keys.find((key) => key.name === 'openai')?.removal;
  const [removal] = (
    JSON.parse(readFileSync(join(homeA, 'key-removals.json'), 'utf8')) as { removals: { account: string }[] }
  ).removals;
  const recorded = removal?.account as string;
  expect(recorded).toMatch(new RegExp(`^${homeId(homeA)}:openai:[0-9a-f]{16}$`));
  return { recorded, id: id as string };
}

const files = (home: string) =>
  ['key-removals.json', 'secrets.json'].map((name) =>
    existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : null
  );

describe('a data folder moved or copied while a removal waits', () => {
  test('a copy never deletes the keychain entry its removal recorded, nor a key the original saved later', async () => {
    const shared = sharedKeychain();
    const { recorded } = await pendingRemovalInA(shared);
    const copy = join(temporary.home, 'copy');
    cpSync(homeA, copy, { recursive: true });
    // The original finishes its removal and saves a replacement.
    expect(await new SecretStore(homeA, shared.keychain).get('openai')).toBeNull();
    const replacement = canaryKey();
    await new SecretStore(homeA, shared.keychain).set('openai', replacement);

    const before = files(copy);
    const deletes = shared.state.deletes.length;
    const error = (await rejection(new SecretStore(copy, shared.keychain).get('openai'))) as {
      code?: string;
      message?: string;
    };
    expect(error.code).toBe('removal_in_other_folder');
    expect(error.message).toContain(homeId(homeA));
    // A path never appears: only the keychain id and the key name.
    expect(error.message).not.toContain('/');
    expect((await rejection(new SecretStore(copy, shared.keychain).set('openai', canaryKey()))).code).toBe(
      'removal_in_other_folder'
    );
    expect([...shared.entries.values()]).toEqual([replacement]);
    expect(shared.entries.has(recorded)).toBe(false);
    expect(shared.state.deletes.length).toBe(deletes);
    expect(files(copy)).toEqual(before);
  });

  test('a moved folder never deletes a key saved by a new folder at its old path', async () => {
    const shared = sharedKeychain();
    const { recorded } = await pendingRemovalInA(shared);
    const moved = join(temporary.home, 'moved');
    renameSync(homeA, moved);
    // A new folder at the old path has no record of the removal, and its entries are that path's.
    mkdirSync(homeA, { mode: 0o700 });
    const replacement = canaryKey();
    await new SecretStore(homeA, shared.keychain).set('openai', replacement);
    // The new folder's key has its own generation, never the recorded one.
    expect(shared.entries.has(recorded)).toBe(true);
    expect(shared.entries.get(recorded)).not.toBe(replacement);

    const deletes = shared.state.deletes.length;
    expect((await rejection(new SecretStore(moved, shared.keychain).get('openai'))).code).toBe('removal_in_other_folder');
    expect([...shared.entries.values()]).toContain(replacement);
    expect(shared.entries.has(recorded)).toBe(true);
    expect(shared.state.deletes.length).toBe(deletes);
  });

  test('removing the key again keeps the recorded entry and never reports the removal as finished', async () => {
    const shared = sharedKeychain();
    const { recorded } = await pendingRemovalInA(shared);
    const moved = join(temporary.home, 'moved');
    renameSync(homeA, moved);
    const store = new SecretStore(moved, shared.keychain);
    const deletes = shared.state.deletes.length;
    expect((await rejection(store.delete('openai'))).code).toBe('removal_in_other_folder');
    const record = JSON.parse(readFileSync(join(moved, 'key-removals.json'), 'utf8')) as {
      removals: { name: string; account: string }[];
    };
    expect(record.removals.map((entry) => [entry.name, entry.account])).toEqual([['openai', recorded]]);
    expect(shared.state.deletes.length).toBe(deletes);
    expect(shared.entries.has(recorded)).toBe(true);
    expect((await store.status()).keys.find((key) => key.name === 'openai')).toMatchObject({
      pending: true,
      otherFolder: recorded.slice(0, 16),
    });
  });

  test('the confirmed recovery ends it, says the keychain entry was kept, and names no path', async () => {
    const shared = sharedKeychain();
    const { recorded, id } = await pendingRemovalInA(shared);
    const moved = join(temporary.home, 'moved');
    renameSync(homeA, moved);
    const store = new SecretStore(moved, shared.keychain);
    const printed: string[] = [];
    spyOn(console, 'log').mockImplementation((line: unknown) => void printed.push(String(line)));
    await keysCommand(store, []);
    expect(printed.join('\n')).toContain(`removal ${id}, started at another location of this folder, keychain id ${recorded.slice(0, 16)}`);
    await keysCommand(store, ['clear-pending', 'openai', '--removal', id, '--yes-no-keychain-copy']);
    const output = printed.join('\n');
    expect(output).toContain(`was NOT deleted: service com.tutur3u.lumen, account ${recorded}`);
    expect(output).toContain(`security delete-generic-password -s com.tutur3u.lumen -a ${recorded}`);
    expect(output).not.toContain(temporary.home);
    expect(shared.entries.has(recorded)).toBe(true);
    expect(await store.get('openai')).toBeNull();
  });
});

test('a recorded account that is not `<16 hex>:<name>` makes the record unreadable, and nothing is deleted', async () => {
  const shared = sharedKeychain();
  const id = '0123456789abcdef';
  for (const account of [`${temporary.home}:openai`, 'openai', `${'0'.repeat(16)}:google`, `${'0'.repeat(15)}:openai`]) {
    const text = `${JSON.stringify({ removals: [{ name: 'openai', id, fileDone: true, account }] })}\n`;
    writeFileSync(join(homeA, 'key-removals.json'), text, { mode: 0o600 });
    const store = new SecretStore(homeA, shared.keychain);
    expect([account, (await rejection(store.get('openai'))).code]).toEqual([account, 'key_removal_pending']);
    expect(readFileSync(join(homeA, 'key-removals.json'), 'utf8')).toBe(text);
  }
  expect(shared.state.deletes).toEqual([]);
});

test('`keys` shows the data folder id and never the folder path', () => {
  const home = join(temporary.home, 'home');
  const data = join(temporary.home, 'data');
  const run = Bun.spawnSync([process.execPath, 'src/cli.ts', 'keys'], {
    cwd: join(import.meta.dir, '..'),
    env: { HOME: home, LUMEN_HOME: data, PATH: process.env.PATH ?? '', LUMEN_KEYCHAIN: 'off' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(run.exitCode).toBe(0);
  expect(output).toContain(`This data folder's keychain id: ${homeId(data)}`);
  expect(output).not.toContain(data);
  expect(output).not.toContain(temporary.home);
});
