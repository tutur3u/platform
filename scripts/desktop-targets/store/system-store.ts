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
/**
 * Linux tags what it seals: "v11" is a key held by the system's store, anything
 * else a key that everybody has. The store asked above can be there while the
 * one that seals, and that cookies use, has fallen back without saying so.
 */
const HELD = Buffer.from('v11');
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
      // On Linux `isAvailable` waits for the keyring's password with the whole
      // app stopped, deaf to a request to end. Only the store's name is asked;
      // what really seals is proved by the tag, in `held`.
      if (store.platform === 'linux') {
        const backend = store.backend();
        if (LINUX.has(backend)) return backend;
      } else if (store.platform === 'win32' && store.isAvailable()) {
        return 'dpapi';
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

  /** Nothing at all is what an empty text seals to: it holds no secret. */
  function held(sealed: Buffer, empty: boolean): void {
    if (store.platform !== 'linux' || (empty && sealed.length === 0)) return;
    if (!sealed.subarray(0, HELD.length).equals(HELD))
      throw new NoSystemStore();
  }

  const keychain = {
    encryptStringAsync: (text: string) =>
      through(async () => {
        const sealed = await store.encrypt(text);
        held(sealed, text === '');
        return sealed;
      }),
    decryptStringAsync: (sealed: Buffer) =>
      through(async () => {
        held(sealed, true);
        return store.decrypt(sealed);
      }),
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
