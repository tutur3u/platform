// On Windows and Linux nothing of a sign-in or a saved key is kept unless the
// system's own store protects it. Without one, no account store is opened.
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type SystemStore = {
  platform: string;
  isAvailable(): boolean;
  isAsyncAvailable(): Promise<boolean>;
  /** Linux only. */
  backend(): string;
  encrypt(text: string): Promise<Buffer>;
  decrypt(sealed: Buffer): Promise<{ result: string }>;
};

/** Anything else, such as "basic_text", seals with a key that everybody has. */
const LINUX = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);
const MARK = 'kept-by-system-store';
const COOKIES = /^Cookies(?:-journal|-wal|-shm)?$/u;

export class NoSystemStore extends Error {
  constructor() {
    super('The system has no store for secrets that can be used');
  }
}

/**
 * Removes cookies that no run with a system store has written: they may be
 * sealed with a fixed key. The person signs in again.
 */
function removeUnmarkedCookies(data: string): void {
  if (existsSync(join(data, MARK))) return;
  if (existsSync(data))
    for (const entry of readdirSync(data, {
      recursive: true,
      withFileTypes: true,
    }))
      if (entry.isFile() && COOKIES.test(entry.name))
        rmSync(join(entry.parentPath, entry.name));
}

export function guardStore(store: SystemStore, probe: () => string) {
  let admitted: string | null = null;

  /** The store in use now. Throws if it can't be used. */
  function current(): string {
    try {
      if (store.isAvailable()) {
        if (store.platform === 'win32') return 'dpapi';
        const backend = store.platform === 'linux' ? store.backend() : '';
        if (LINUX.has(backend)) return backend;
      }
    } catch {
      // A store that can't say is no store.
    }
    throw new NoSystemStore();
  }

  async function usable(): Promise<string> {
    const name = current();
    if (!(await store.isAsyncAvailable().catch(() => false)))
      throw new NoSystemStore();
    return name;
  }

  /** Checked before and after, so a store that goes away saves nothing. */
  async function through<T>(use: () => Promise<T>): Promise<T> {
    const before = await usable();
    const result = await use();
    if ((await usable()) !== before) throw new NoSystemStore();
    return result;
  }

  const keychain = {
    encryptStringAsync: (text: string) => through(() => store.encrypt(text)),
    decryptStringAsync: (sealed: Buffer) =>
      through(() => store.decrypt(sealed)),
  };

  return {
    keychain,
    /** Once at the start, before any account store. False: none is opened. */
    async admit(data: string): Promise<boolean> {
      admitted = null;
      try {
        const name = current();
        const text = probe();
        const sealed = await keychain.encryptStringAsync(text);
        const { result } = await keychain.decryptStringAsync(sealed);
        if (result !== text || current() !== name) return false;
        removeUnmarkedCookies(data);
        writeFileSync(join(data, MARK), '', { mode: 0o600 });
        admitted = name;
        return true;
      } catch {
        return false;
      }
    },
    /** Before every account store is opened. */
    require(): void {
      if (admitted === null || current() !== admitted)
        throw new NoSystemStore();
    },
  };
}
