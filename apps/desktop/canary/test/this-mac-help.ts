import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Keychain } from '../src/main/this-mac/keys.ts';
import type { Place } from '../src/main/this-mac/place.ts';
import { Places } from '../src/main/this-mac/places.ts';
import {
  firstLists,
  Store,
  type StoreOptions,
} from '../src/main/this-mac/store.ts';

/** Answers like Electron's safeStorage, with the same words when it fails. */
export function fakeKeychain() {
  let secret = randomBytes(32);
  let refuses = '';
  const keychain: Keychain = {
    async encryptStringAsync(text) {
      if (refuses)
        throw new Error(
          'Error while encrypting the text provided to safeStorage.encryptStringAsync.'
        );
      const start = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', secret, start);
      const sealed = [start, cipher.update(text, 'utf8'), cipher.final()];
      return Buffer.concat([...sealed, cipher.getAuthTag()]);
    },
    async decryptStringAsync(sealed) {
      if (refuses) throw new Error(refuses);
      try {
        const plain = createDecipheriv(
          'aes-256-gcm',
          secret,
          sealed.subarray(0, 12)
        );
        plain.setAuthTag(sealed.subarray(-16));
        const text = [plain.update(sealed.subarray(12, -16)), plain.final()];
        return { result: Buffer.concat(text).toString('utf8') };
      } catch {
        throw new Error(
          'Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.'
        );
      }
    },
  };
  return {
    keychain,
    refuse(
      text = 'safeStorage.decryptStringAsync is temporarily unavailable. Please try again.'
    ) {
      refuses = text;
    },
    allow() {
      refuses = '';
    },
    /** What happens after the login password was reset. */
    replace() {
      secret = randomBytes(32);
    },
  };
}

export const NAMES = { todo: 'To do', done: 'Done' };

export function temporary(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), 'this-mac-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** Every file below a folder with a mark of its content. */
export function snapshot(folder: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile())
      .map((file) => join(file.parentPath, file.name))
      .sort()
      .map((path) => [
        path.slice(folder.length + 1),
        createHash('sha256').update(readFileSync(path)).digest('hex'),
      ])
  );
}

export type Opened = Awaited<ReturnType<typeof aMac>>;

/** A folder "This Mac" with one place in use, as after the first entry. */
export async function aMac(t: TestContext, folder = temporary(t)) {
  const root = join(folder, 'This Mac');
  const chain = fakeKeychain();
  const places = new Places(root);
  const clock = { now: new Date(2026, 11, 24, 9) };
  const warnings: unknown[] = [];
  const now = () => clock.now;

  const storeOf = (db: Store['db'], place: Place, key: Buffer) => {
    const options: StoreOptions = {
      now,
      names: NAMES,
      copy: (kind) => place.copy(db, key, kind),
      copyFailed: (error) => warnings.push(error),
    };
    return new Store(db, options);
  };
  const look = (place: Place) => place.look(chain.keychain);
  /** Opens the place as a start of the app does. */
  const start = async (place: Place) => {
    const found = await look(place);
    if (found.state !== 'good') throw new Error(`not good: ${found.state}`);
    const store = storeOf(place.open(found.key), place, found.key);
    t.after(() => store.db.close());
    return { store, key: found.key, place };
  };
  const begin = async () => {
    const place = places.fresh();
    const { db } = await place.create(chain.keychain, (made) =>
      firstLists(made, { names: NAMES, now })
    );
    db.close();
    places.use(place);
    return start(place);
  };
  const nextDay = (days = 1) => {
    clock.now = new Date(clock.now.getTime() + days * 86_400_000);
  };
  return { root, chain, places, clock, warnings, look, start, begin, nextDay };
}

export const task = (list: string, name: string, more = {}) => ({
  name,
  description: '',
  list,
  priority: null,
  start: null,
  end: null,
  completed: null,
  ...more,
});

export const event = (title: string, more = {}) => ({
  title,
  description: '',
  colour: 'BLUE',
  location: '',
  first: null,
  last: null,
  start: Date.UTC(2026, 11, 24, 3),
  end: Date.UTC(2026, 11, 24, 4),
  zone: 'Asia/Ho_Chi_Minh',
  ...more,
});

export const contact = (name: string, more = {}) => ({
  name,
  company: '',
  phones: '',
  emails: '',
  birthday: null,
  address: '',
  note: '',
  ...more,
});

/** A formatted text with a paragraph for each line. */
export const written = (text: string) => ({
  type: 'doc',
  content: text.split('\n').map((line) => ({
    type: 'paragraph',
    ...(line && { content: [{ type: 'text', text: line }] }),
  })),
});
export const note = (title: string, text = '') => ({
  title,
  content: written(text),
  archived: false,
});
