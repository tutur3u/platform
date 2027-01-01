import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { tasks } from '../src/main/places/apps/tasks.ts';
import { type CopyKey, copyKeyIn } from '../src/main/places/copy-key.ts';
import {
  COPY_LASTS_MS,
  type Copied,
  keyFrom,
  LastCopy,
  opened,
} from '../src/main/places/last-copy.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { account } = await import('../src/main/active-account.ts');
const TEAM = '11111111-1111-4111-8111-111111111111';
const BOARD = '22222222-2222-4222-8222-222222222222';
const rest = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
/** The cookies of one account, as far as the key needs them. */
function aKey() {
  const state = { value: null as string | null, isHidden: true };
  const key: CopyKey = {
    get: async () => state.value,
    set: async (value) => void (state.value = value),
    remove: async () => void (state.value = null),
    isHidden: async () => state.isHidden,
  };
  return { key, state };
}
async function aFolder(t: TestContext) {
  const outside = await mkdtemp(join(tmpdir(), 'last-reads-'));
  /** Whatever still writes there ends before the folder goes. */
  const ends: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const end of ends) await end();
    await rm(outside, { recursive: true, force: true });
  });
  return { outside, folder: join(outside, 'Last Reads'), ends };
}
const filesIn = (folder: string) =>
  existsSync(folder) ? readdirSync(folder) : [];
const copiedAt = (at: number, name = 'Water the plants'): Copied => ({
  at,
  workspaces: [{ id: TEAM, name: 'Secret team', word: 'personal' }],
  reads: [
    {
      ...{ app: 'tasks', word: 'w' },
      question: { list: 'boards', given: {} },
      snapshot: {
        at,
        value: {
          next: null,
          rows: [
            {
              ...{ id: BOARD, kind: 'board', fields: { name }, seen: '' },
              ...{ cannot: {}, locked: {}, inTrash: false },
            },
          ],
        },
      },
    },
  ],
});
const quick = { exclude: async () => {}, wait: 1 };

test('what was kept comes back, and the file says nothing by itself', async (t) => {
  const { folder } = await aFolder(t);
  const { key, state } = aKey();
  const steps: string[] = [];
  const copy = new LastCopy(folder, {
    exclude: async () =>
      void steps.push(`out of the backups, ${filesIn(folder)}`),
    wait: 1,
  });
  const copied = copiedAt(Date.now());
  copy.keep(key, 'anna', () => copied);
  await rest();
  // No file is there before the folder is out of the backups.
  assert.deepEqual(steps, ['out of the backups, ']);
  const [name = '', ...more] = filesIn(folder);
  assert.deepEqual(more, []);
  const file = readFileSync(join(folder, name));
  const [, secret = 'none'] = state.value?.split('.') ?? [];
  for (const said of ['Water', 'Secret team', 'anna', TEAM, BOARD, secret]) {
    assert.equal(file.includes(said), false, said);
    assert.equal(name.includes(said), false, said);
  }
  assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  const next = new LastCopy(folder, quick);
  assert.deepEqual(await next.open(key, 'anna'), copied);
});

test('a copy that is not exactly right is deleted with its key', async (t) => {
  const kinds: Record<
    string,
    (at: { path: string; state: { value: string | null } }) => Promise<string>
  > = {
    'another person': async () => 'ben',
    'a changed byte': async ({ path }) => {
      const file = readFileSync(path);
      file[file.length - 1] = (file[file.length - 1] ?? 0) ^ 1;
      await writeFile(path, file);
      return 'anna';
    },
    'half a file': async ({ path }) => {
      await writeFile(path, readFileSync(path).subarray(0, 20));
      return 'anna';
    },
    'the key of another file': async ({ state }) => {
      const other = Buffer.alloc(32, 7).toString('base64url');
      state.value = `${state.value?.split('.')[0]}.${other}`;
      return 'anna';
    },
    'more than seven days': async () => {
      const now = Date.now();
      t.mock.method(Date, 'now', () => now + COPY_LASTS_MS);
      return 'anna';
    },
    'a clock that went back': async () => {
      const now = Date.now();
      t.mock.method(Date, 'now', () => now - 3_600_000);
      return 'anna';
    },
  };
  for (const [about, change] of Object.entries(kinds)) {
    const { folder } = await aFolder(t);
    const { key, state } = aKey();
    const copy = new LastCopy(folder, quick);
    const copied = copiedAt(Date.now());
    copy.keep(key, 'anna', () => copied);
    await rest();
    const [name = ''] = filesIn(folder);
    const person = await change({ path: join(folder, name), state });
    assert.equal(await copy.open(key, person), null, about);
    assert.deepEqual(filesIn(folder), [], about);
    assert.equal(state.value, null, about);
    t.mock.restoreAll();
  }
});

test('one that was read more than seven days ago stays out', async (t) => {
  const { folder } = await aFolder(t);
  const { key } = aKey();
  const copy = new LastCopy(folder, quick);
  const old = copiedAt(Date.now() - COPY_LASTS_MS);
  copy.keep(key, 'anna', () => ({ ...old, at: Date.now() }));
  await rest();
  assert.deepEqual((await copy.open(key, 'anna'))?.reads, []);
});

test('what gets too old while it waits to be written stays out as well', async (t) => {
  const { folder } = await aFolder(t);
  const { key, state } = aKey();
  const now = Date.now();
  const then = now + COPY_LASTS_MS;
  const copy = new LastCopy(folder, quick);
  copy.keep(key, 'anna', () => ({ ...copiedAt(now), at: then }));
  t.mock.method(Date, 'now', () => then);
  await rest();
  const [name = ''] = filesIn(folder);
  const own = keyFrom(state.value);
  assert.ok(own);
  const file = readFileSync(join(folder, name));
  assert.deepEqual(opened(own, 'anna', file).reads, []);
});

test('names that get too old at any step leave no new file', async (t) => {
  const now = Date.now();
  // It is asked five times until the first file takes its place.
  for (let last = 0; last < 5; last += 1) {
    const { folder } = await aFolder(t);
    const { key } = aKey();
    let asked = 0;
    const date = t.mock.method(Date, 'now', () => now);
    const copy = new LastCopy(folder, quick);
    copy.keep(key, 'anna', () => {
      if (asked === last)
        date.mock.mockImplementation(() => now + COPY_LASTS_MS);
      asked += 1;
      return copiedAt(now);
    });
    await rest();
    assert.equal(asked, last + 1);
    assert.deepEqual(filesIn(folder), []);
    date.mock.restore();
  }
});

test('nothing is written if the key could be read or the folder is in the backups', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { folder } = await aFolder(t);
  const { key, state } = aKey();
  state.isHidden = false;
  new LastCopy(folder, quick).keep(key, 'anna', () => copiedAt(Date.now()));
  await rest();
  assert.deepEqual(filesIn(folder), []);
  assert.equal(state.value, null);
  state.isHidden = true;
  const exclude = async () => {
    throw new Error('It is in the backups');
  };
  const backedUp = new LastCopy(folder, { exclude, wait: 1 });
  backedUp.keep(key, 'anna', () => copiedAt(Date.now()));
  await rest();
  assert.deepEqual(filesIn(folder), []);
});

test('the key counts as hidden only if the right file does not show it', async (t) => {
  const { outside } = await aFolder(t);
  const web = { cookies: {}, getStoragePath: () => outside };
  const key = copyKeyIn(web as unknown as Parameters<typeof copyKeyIn>[0]);
  assert.equal(await key.isHidden('the secret'), false);
  await mkdir(join(outside, 'Network'));
  const path = join(outside, 'Network', 'Cookies');
  await writeFile(path, 'another.example v10');
  assert.equal(await key.isHidden('the secret'), false);
  await writeFile(path, 'copy.invalid v10 closed');
  assert.equal(await key.isHidden('the secret'), true);
  await writeFile(`${path}-journal`, 'copy.invalid the secret');
  assert.equal(await key.isHidden('the secret'), false);
});

test('a lock or a deletion while it is written leaves no file', async (t) => {
  const { folder } = await aFolder(t);
  const { key, state } = aKey();
  const copy = new LastCopy(folder, quick);
  let asked = 0;
  // It may still be written at first, and no longer once the file is there.
  copy.keep(key, 'anna', () => {
    asked += 1;
    return asked < 5 ? copiedAt(Date.now()) : null;
  });
  await rest();
  assert.equal(asked, 5);
  assert.deepEqual(filesIn(folder), []);
  copy.keep(key, 'anna', () => copiedAt(Date.now()));
  await new Promise((go) => setTimeout(go, 2));
  await copy.forget(key);
  await rest();
  assert.deepEqual(filesIn(folder), []);
  assert.equal(state.value, null);
});

test('a system that never answers holds back no deletion', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { folder } = await aFolder(t);
  const { key, state } = aKey();
  const exclude = () => new Promise<void>(() => {});
  const copy = new LastCopy(folder, { exclude, wait: 1, limit: 20 });
  copy.keep(key, 'anna', () => copiedAt(Date.now()));
  await rest(10);
  assert.notEqual(state.value, null);
  await copy.forget(key);
  assert.equal(existsSync(folder), false);
  assert.equal(state.value, null);
});

test('nobody waits while the system takes the folder out of the backups', async (t) => {
  const { folder } = await aFolder(t);
  const { key } = aKey();
  const { promise, resolve } = Promise.withResolvers<void>();
  const copy = new LastCopy(folder, { exclude: () => promise, wait: 1 });
  copy.keep(key, 'anna', () => copiedAt(Date.now()));
  await rest(10);
  const late = rest(200).then(() => 'late');
  assert.equal(await Promise.race([copy.open(key, 'anna'), late]), null);
  assert.deepEqual(filesIn(folder), []);
  resolve();
  await rest();
  assert.equal(filesIn(folder).length, 1);
});

test('a folder that was made anew meanwhile gets no file before it is out', async (t) => {
  const { folder } = await aFolder(t);
  const { key } = aKey();
  const { promise, resolve } = Promise.withResolvers<void>();
  const seen: string[][] = [];
  const exclude = async () => {
    seen.push(filesIn(folder));
    if (seen.length === 1) await promise;
  };
  const copy = new LastCopy(folder, { exclude, wait: 1 });
  copy.keep(key, 'anna', () => copiedAt(Date.now()));
  await rest(10);
  await copy.drop();
  copy.keep(key, 'anna', () => copiedAt(Date.now()));
  await rest(10);
  assert.equal(seen.length, 1);
  resolve();
  await rest();
  assert.deepEqual(seen, [[], []]);
  assert.equal(filesIn(folder).length, 1);
});

test('a folder that somebody deleted is taken out of the backups again', async (t) => {
  const { folder } = await aFolder(t);
  const { key } = aKey();
  let times = 0;
  const exclude = async () => void (times += 1);
  const copy = new LastCopy(folder, { exclude, wait: 1 });
  for (const expected of [1, 1, 2]) {
    if (expected === 2) await rm(folder, { recursive: true });
    copy.keep(key, 'anna', () => copiedAt(Date.now()));
    await rest();
    assert.equal(times, expected);
    assert.equal(filesIn(folder).length, 1);
  }
});

test('one that is too large is not written, and the one before stays', async (t) => {
  const { folder } = await aFolder(t);
  const { key } = aKey();
  const copy = new LastCopy(folder, quick);
  copy.keep(key, 'anna', () => copiedAt(Date.now(), 'Small'));
  await rest();
  const large = 'x'.repeat(13 * 1024 * 1024);
  copy.keep(key, 'anna', () => copiedAt(Date.now(), large));
  await rest(400);
  const { reads } = (await copy.open(key, 'anna')) ?? { reads: [] };
  assert.match(JSON.stringify(reads), /Small/);
});

test('at the start, files without their key go, also half written ones', async (t) => {
  const { folder } = await aFolder(t);
  const { key, state } = aKey();
  const copy = new LastCopy(folder, quick);
  copy.keep(key, 'anna', () => copiedAt(Date.now()));
  await rest();
  const [own = ''] = filesIn(folder);
  await writeFile(join(folder, `${own}.new`), 'half');
  await writeFile(join(folder, `${'0'.repeat(32)}.copy`), 'of an old account');
  const next = new LastCopy(folder, quick);
  await next.tidy(key);
  assert.deepEqual(filesIn(folder), [own]);
  state.value = null;
  await next.tidy(key);
  assert.deepEqual(filesIn(folder), []);
});
