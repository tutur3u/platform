// A save that replaces a key can stop at any step: the process is killed, or a write
// fails. Whatever step it stops at, the folder and keychain it leaves behind recover
// on the next start to one key, recorded and readable: the key saved before, until the
// keychain has confirmed the new one, and the new one after. No removal that is
// waiting without a generation to record again ever names the recorded key's entry.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import { homeId, type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let data: string;
beforeEach(() => {
  temporary = temporaryHome();
  data = join(temporary.home, 'data');
  mkdirSync(data, { mode: 0o700 });
});
afterEach(() => temporary.cleanup());

const FILES = ['key-generations.json', 'key-removals.json'] as const;
type Snapshot = { files: (string | null)[]; keychain: Map<string, string> };
type Removal = { account: string; restore?: string };

function keychainOf(entries: Map<string, string>) {
  const mode = { set: 'ok' as 'ok' | 'fail' | 'stored-then-fail', delete: 'ok' as 'ok' | 'fail' };
  let afterChange = () => {};
  const keychain: Keychain = {
    get: async ({ name }) => entries.get(name) ?? null,
    set: async ({ name, value }) => {
      if (mode.set === 'fail') throw new Error('keychain refused');
      entries.set(name, value);
      afterChange();
      if (mode.set === 'stored-then-fail') throw new Error('keychain refused');
    },
    delete: async ({ name }) => {
      if (mode.delete === 'fail') throw new Error('keychain refused');
      const had = entries.delete(name);
      afterChange();
      return had;
    },
  };
  return { keychain, mode, onChange: (run: () => void) => (afterChange = run) };
}

const open = (keychain: Keychain) => new SecretStore(data, keychain, SECRETS, { waitMs: 200 });
const read = (file: string) => (existsSync(join(data, file)) ? readFileSync(join(data, file), 'utf8') : null);

/** Every state the folder and keychain pass through, one after each change to either. */
function recordStates(store: SecretStore, entries: Map<string, string>, onChange: (run: () => void) => void) {
  const states: Snapshot[] = [];
  const take = () => states.push({ files: FILES.map(read), keychain: new Map(entries) });
  take();
  onChange(take);
  const parts = store as unknown as Record<'generations' | 'pending', { write: (...args: unknown[]) => void }>;
  for (const part of [parts.generations, parts.pending]) {
    const write = part.write.bind(part);
    part.write = (...args) => {
      write(...args);
      take();
    };
  }
  return states;
}

function restore(state: Snapshot, entries: Map<string, string>) {
  FILES.forEach((file, index) => {
    const text = state.files[index];
    if (typeof text !== 'string') rmSync(join(data, file), { force: true });
    else writeFileSync(join(data, file), text, { mode: 0o600 });
  });
  for (const lock of ['secrets.json.lock', 'key-removals.json.lock']) rmSync(join(data, lock), { force: true });
  entries.clear();
  for (const [account, value] of state.keychain) entries.set(account, value);
}

/** The removals waiting in a state never name the recorded key's entry without a generation to record again. */
function expectNoRemovalOfRecordedKey(state: Snapshot) {
  const [generationsText, removalsText] = state.files;
  const generation = generationsText
    ? (JSON.parse(generationsText) as { generations: Record<string, string> }).generations.openai
    : undefined;
  const removals = removalsText ? (JSON.parse(removalsText) as { removals: Removal[] }).removals : [];
  const recorded = generation ? `${homeId(data)}:openai:${generation}` : null;
  for (const removal of removals) {
    if (removal.account === recorded) expect(removal.restore).toBeDefined();
  }
}

/** After a restart from `state`, the one key Lumen reads and the keychain entries left for it. */
async function afterRestart(state: Snapshot, entries: Map<string, string>) {
  restore(state, entries);
  const { keychain } = keychainOf(entries);
  const value = await open(keychain).get('openai');
  const generation = (JSON.parse(read('key-generations.json') ?? '{"generations":{}}') as {
    generations: Record<string, string>;
  }).generations.openai;
  const left = [...entries.keys()].filter((account) => account.startsWith(`${homeId(data)}:openai:`));
  return { value, generation, left, removals: read('key-removals.json') };
}

/** After a restart from `state` whose keychain refuses deletes, the key's recorded generation. */
async function refusedRestart(state: Snapshot, entries: Map<string, string>) {
  restore(state, entries);
  const { keychain, mode } = keychainOf(entries);
  mode.delete = 'fail';
  const outcome = await open(keychain)
    .get('openai')
    .then(
      (value) => value,
      (error) => (error instanceof LumenError ? error.code : String(error))
    );
  const generation = (JSON.parse(read('key-generations.json') ?? '{"generations":{}}') as {
    generations: Record<string, string>;
  }).generations.openai;
  return { outcome, generation };
}

describe('a save that replaces a key, stopped at any step', () => {
  for (const failure of ['fail', 'stored-then-fail'] as const) {
    test(`whose keychain write fails (${failure}) always comes back with the key saved before`, async () => {
      const entries = new Map<string, string>();
      const box = keychainOf(entries);
      const before = canaryKey();
      await open(box.keychain).set('openai', before);
      const kept = (JSON.parse(read('key-generations.json') ?? '') as { generations: Record<string, string> })
        .generations.openai;

      const store = open(box.keychain);
      const states = recordStates(store, entries, box.onChange);
      box.mode.set = failure;
      const failed = await store.set('openai', canaryKey()).then(
        () => 'resolved',
        (error) => (error instanceof LumenError ? error.code : String(error))
      );
      expect(failed).toBe('key_not_saved');
      expect(states.length).toBeGreaterThan(3);

      for (const [index, state] of states.entries()) {
        expectNoRemovalOfRecordedKey(state);
        const refused = await refusedRestart(state, entries);
        // Named even while the keychain refuses to finish the removal.
        expect({ index, generation: refused.generation }).toEqual({ index, generation: kept });
        const restarted = await afterRestart(state, entries);
        expect({ index, ...restarted }).toEqual({
          index,
          value: before,
          generation: kept,
          left: [`${homeId(data)}:openai:${kept}`],
          removals: restarted.removals === null ? null : '{"removals":[]}\n',
        });
      }
    });
  }

  test('that the keychain confirms comes back with one key, recorded: the new one once confirmed', async () => {
    const entries = new Map<string, string>();
    const box = keychainOf(entries);
    const before = canaryKey();
    await open(box.keychain).set('openai', before);

    const store = open(box.keychain);
    const states = recordStates(store, entries, box.onChange);
    const after = canaryKey();
    await store.set('openai', after);
    expect(states.length).toBeGreaterThan(3);

    let confirmed = false;
    for (const [index, state] of states.entries()) {
      expectNoRemovalOfRecordedKey(state);
      const restarted = await afterRestart(state, entries);
      // Once a restart reads the new key, every later step does too.
      if (restarted.value === after) confirmed = true;
      expect({ index, value: restarted.value }).toEqual({ index, value: confirmed ? after : before });
      expect({ index, left: restarted.left }).toEqual({
        index,
        left: [`${homeId(data)}:openai:${restarted.generation}`],
      });
    }
    expect(confirmed).toBe(true);
  });
});

describe("a removal waiting for a save's new entry", () => {
  async function saveStoppedAfterFailedWrite() {
    const entries = new Map<string, string>();
    const box = keychainOf(entries);
    const before = canaryKey();
    await open(box.keychain).set('openai', before);
    const kept = (JSON.parse(read('key-generations.json') ?? '') as { generations: Record<string, string> })
      .generations.openai;
    // The process stops right after the keychain write fails: the generation recorded is the new one.
    const store = open(box.keychain);
    const parts = store as unknown as Record<'generations', { set: (...args: unknown[]) => void }>;
    const set = parts.generations.set.bind(parts.generations);
    let sets = 0;
    parts.generations.set = (...args) => {
      sets += 1;
      if (sets === 2) throw new Error('stopped');
      set(...args);
    };
    box.mode.set = 'stored-then-fail';
    await store.set('openai', canaryKey()).catch(() => {});
    return { entries, before, kept };
  }

  test('is ended by clear-pending with the key saved before recorded again', async () => {
    const { entries, before, kept } = await saveStoppedAfterFailedWrite();
    const [removal] = (JSON.parse(read('key-removals.json') ?? '') as { removals: (Removal & { id: string })[] })
      .removals;
    expect(removal?.restore).toBe(kept);
    const { keychain } = keychainOf(entries);
    const store = open(keychain);
    const cleared = await store.clearPendingRemoval('openai', removal?.id ?? '');
    expect(cleared.keptAccount).toBe(removal?.account ?? '');
    expect(await store.get('openai')).toBe(before);
  });

  test('whose generation to restore is not a generation makes the record damaged', async () => {
    const { entries } = await saveStoppedAfterFailedWrite();
    const record = JSON.parse(read('key-removals.json') ?? '') as { removals: Removal[] };
    for (const restore of ['', 'not-a-generation', 42]) {
      writeFileSync(
        join(data, 'key-removals.json'),
        JSON.stringify({ removals: record.removals.map((entry) => ({ ...entry, restore })) }),
        { mode: 0o600 }
      );
      const { keychain } = keychainOf(entries);
      const outcome = await open(keychain)
        .get('openai')
        .then(
          () => 'resolved',
          (error) => (error instanceof LumenError ? error.code : String(error))
        );
      expect({ restore, outcome }).toEqual({ restore, outcome: 'key_removal_pending' });
    }
  });
});

test('a save whose removal changes while the keychain writes stops before deleting the key it replaces', async () => {
  const entries = new Map<string, string>();
  const box = keychainOf(entries);
  const before = canaryKey();
  await open(box.keychain).set('openai', before);
  const kept = (JSON.parse(read('key-generations.json') ?? '') as { generations: Record<string, string> })
    .generations.openai;
  const keptAccount = `${homeId(data)}:openai:${kept}`;

  // Another writer gives the waiting removal a new id while the keychain stores the new key.
  let rewritten = false;
  box.onChange(() => {
    if (rewritten) return;
    rewritten = true;
    const record = JSON.parse(read('key-removals.json') ?? '') as { removals: { id: string }[] };
    for (const removal of record.removals) removal.id = 'ffffffffffffffff';
    writeFileSync(join(data, 'key-removals.json'), JSON.stringify(record), { mode: 0o600 });
  });
  const outcome = await open(box.keychain)
    .set('openai', canaryKey())
    .then(
      () => 'resolved',
      (error) => (error instanceof LumenError ? error.code : String(error))
    );
  expect(rewritten).toBe(true);
  expect(outcome).toBe('removal_changed');
  expect(entries.get(keptAccount)).toBe(before);

  const { keychain } = keychainOf(entries);
  expect(await open(keychain).get('openai')).toBe(before);
  const live = [...entries.keys()].filter((account) => account.startsWith(`${homeId(data)}:openai:`));
  expect(live).toEqual([keptAccount]);
});
