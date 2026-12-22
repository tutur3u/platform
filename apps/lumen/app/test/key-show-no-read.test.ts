// Before the owner consents, neither the system window nor `lumen keys show` reads a key:
// no keychain read and no parse of the key file. Counted with an in-memory keychain and a
// spy on the key file's reader; a fake window and a fake terminal stand in for the real
// ones. Synthetic values only.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { keysCommand, type ShowTerminal } from '../src/cli-keys';
import { FileSecretStore } from '../src/secrets/file-store';
import { type NativeKeyViewer, viewKey } from '../src/secrets/key-viewer';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let fileReads: ReturnType<typeof spyOn>;
beforeEach(() => {
  temporary = temporaryHome();
  fileReads = spyOn(FileSecretStore.prototype, 'read');
});
afterEach(() => {
  fileReads.mockRestore();
  temporary.cleanup();
});

/** A keychain that counts reads, and a saved key `Work`, reopened as after a restart. */
async function saved(mode: 'keychain' | 'file') {
  const box = memoryKeychain();
  const reads = { count: 0 };
  const keychain: Keychain = { ...box, get: async (query) => (reads.count++, box.get(query)) };
  const first = new SecretStore(temporary.home, keychain);
  if (mode === 'file') await first.useFile();
  const value = canaryKey();
  const { id } = await labeledKeys.add(first, 'openai', 'Work', value);
  const store = new SecretStore(temporary.home, keychain);
  reads.count = 0;
  fileReads.mockClear();
  return { store, id, value, reads };
}

function window(answer: 'show' | 'cancel' | 'unavailable') {
  const shown: string[] = [];
  const viewer: NativeKeyViewer = { supported: true, confirm: async () => answer, display: (text) => void shown.push(text.value) };
  return { viewer, shown };
}

function terminalAnswering(answer: string, isTerminal = true) {
  const written: string[] = [];
  const asked: string[] = [];
  const io: ShowTerminal = {
    isTerminal: () => isTerminal,
    ask: async (label) => (asked.push(label), answer),
    write: (text) => void written.push(text),
  };
  return { io, written, asked };
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string };
  }
  throw new Error('expected a rejection');
}

describe('the system window with the key file', () => {
  for (const answer of ['cancel', 'unavailable'] as const) {
    test(`does not parse the key file when the answer is ${answer}`, async () => {
      const { store, id, value } = await saved('file');
      const { viewer, shown } = window(answer);
      const result = await viewKey(store, viewer, 'openai', id, 'en');
      expect(result.result).toBe(answer === 'cancel' ? 'declined' : 'terminal');
      expect(fileReads).toHaveBeenCalledTimes(0);
      expect(shown).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(value);
    });
  }

  test('parses the key file only once the owner chooses to show the key', async () => {
    const { store, id, value } = await saved('file');
    const { viewer, shown } = window('show');
    expect(await viewKey(store, viewer, 'openai', id, 'en')).toEqual({ result: 'shown' });
    expect(fileReads).toHaveBeenCalled();
    expect(shown).toEqual([value]);
  });
});

describe('lumen keys show', () => {
  for (const mode of ['keychain', 'file'] as const) {
    test(`with the ${mode}, reads nothing until show is typed, and nothing when it is not`, async () => {
      const { store, id, reads, value } = await saved(mode);
      const declined = terminalAnswering('no');
      expect((await rejection(keysCommand(store, ['show', 'openai', id], declined.io))).code).toBe('cancelled');
      expect(declined.asked).toHaveLength(1);
      expect(reads.count).toBe(0);
      expect(fileReads).toHaveBeenCalledTimes(0);
      expect(declined.written.join('')).not.toContain(value);

      const confirmed = terminalAnswering('show');
      await keysCommand(store, ['show', 'openai', 'Work'], confirmed.io);
      expect(confirmed.written[0]).toBe(`${value}\n`);
      expect(reads.count + fileReads.mock.calls.length).toBeGreaterThan(0);
    });
  }

  test('without a terminal on both ends, nothing is read or asked', async () => {
    const { store, id, reads } = await saved('keychain');
    const piped = terminalAnswering('show', false);
    expect((await rejection(keysCommand(store, ['show', 'openai', id], piped.io))).code).toBe('usage');
    expect(piped.asked).toEqual([]);
    expect(reads.count).toBe(0);
  });

  test('a key whose removal waits is refused before asking, without a read', async () => {
    const { store, id, reads } = await saved('keychain');
    const failing = new SecretStore(temporary.home, { ...memoryKeychain(), delete: async () => Promise.reject(new Error('locked')) });
    await rejection(labeledKeys.remove(failing, 'openai', id));
    reads.count = 0;
    const asked = terminalAnswering('show');
    expect((await rejection(keysCommand(store, ['show', 'openai', id], asked.io))).code).toBe('key_not_set');
    expect(asked.asked).toEqual([]);
    expect(reads.count).toBe(0);
  });
});
