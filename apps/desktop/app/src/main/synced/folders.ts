import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  openSync,
  readFileSync,
  rmdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  closeWhole,
  createDatabase,
  type Db,
  LOGS,
  meta,
  openDatabase,
  setMeta,
} from '../this-mac/database.ts';
import {
  flush,
  isThere,
  makeFolder,
  moveNew,
  namesIn,
  remove,
  writeWhole,
} from '../this-mac/disk.ts';
import { isId } from '../this-mac/fields.ts';
import { type Keychain, newKey, readKey, sealKey } from '../this-mac/keys.ts';
import { Outbox, OUTBOX } from './outbox.ts';
import { fillCache } from './store.ts';

/** The form of these files. Any other one stays shut. */
const FORMAT = 2;
export type Owner = { account: string; workspace: string; name: string };
export type Folder = Owner & { folder: string };
export type Files = { cache: Db; outbox: Db };

const OWNER = 'owner';
const LEAVING = 'leaving';
const CACHE = 'cache';
const UNSENT = 'outbox';
const filesOf = (name: string) => [
  // The key first: without it the rest is noise.
  `${name}.key`,
  `${name}.key.partial`,
  ...['', '.partial'].flatMap((part) =>
    ['', '-journal', ...LOGS].map((end) => `${name}.db${part}${end}`)
  ),
];

/** The files of another account, of a newer app, or of nobody we know. */
export class Closed extends Error {}

/** SQLite's own word that a file is bad, or that its key does not fit. */
const isDamage = (error: unknown) =>
  /^SQLITE_(?:NOTADB|CORRUPT)/.test(
    (error as { code?: string } | null)?.code ?? ''
  );

/**
 * One folder for each account and workspace, under a name that says nothing.
 * It holds two files with a key each. The cache can always be fetched again.
 * The outbox can't, so nothing but a finished sign-out deletes it.
 */
export class Folders {
  readonly #root: string;
  readonly #keychain: Keychain;
  /** With work in them, and nobody can say now whose it is. */
  #unknown = 0;
  /** Opened by this app, and not given up since. */
  readonly #open = new Set<string>();

  constructor(root: string, keychain: Keychain) {
    this.#root = root;
    this.#keychain = keychain;
  }

  #path(folder: string, name = ''): string {
    if (!isId(folder)) throw new Closed('Not one of these folders');
    return join(this.#root, folder, name);
  }

  /** As of the last look. Nobody signs out over one of these. */
  get hasUnknown(): boolean {
    return this.#unknown > 0;
  }

  /** Those that can be read. The others stay where they are. */
  async all(): Promise<Folder[]> {
    const found: Folder[] = [];
    let unknown = 0;
    for (const folder of namesIn(this.#root).filter(isId)) {
      if (this.isLeaving(folder) && !this.#open.has(folder)) {
        const has = await this.#holdsWork(folder);
        if (has === 'no') {
          this.removeWhole(folder);
          continue;
        }
        // Never deleted: this was written after the sign-out was given up.
        if (has === 'yes') this.unmark(folder);
      }
      const path = this.#path(folder, OWNER);
      const mayHoldWork = isThere(this.#path(folder, `${UNSENT}.db`));
      if (!isThere(path)) {
        if (mayHoldWork) unknown++;
        continue;
      }
      try {
        const { result } = await this.#keychain.decryptStringAsync(
          readFileSync(path)
        );
        const { account, workspace, name } = JSON.parse(result) as Owner;
        if (![account, workspace].every(isId) || typeof name !== 'string')
          throw new Closed('It does not say whose it is');
        found.push({ folder, account, workspace, name });
      } catch {
        if (mayHoldWork) unknown++;
        console.warn('[synced] A folder can’t be read now, and stays');
      }
    }
    this.#unknown = unknown;
    return found;
  }

  /** Whether something in there is not on the server. Its key goes first. */
  async #holdsWork(folder: string): Promise<'yes' | 'no' | 'unclear'> {
    const path = this.#path(folder, `${UNSENT}.db`);
    if (!isThere(path)) return 'no';
    const found = await readKey(
      this.#path(folder, `${UNSENT}.key`),
      this.#keychain
    );
    if (found.state === 'missing') return 'no';
    if (found.state !== 'good') return 'unclear';
    try {
      const outbox = new Outbox(openDatabase(path, found.key));
      try {
        return outbox.isEmpty() ? 'no' : 'yes';
      } finally {
        outbox.close();
      }
    } catch {
      return 'unclear';
    }
  }

  /** The one of this owner, made if there is none. */
  async for(owner: Owner): Promise<Folder> {
    const known = (await this.all()).find(
      ({ account, workspace }) =>
        account === owner.account && workspace === owner.workspace
    );
    const { account, workspace, name } = owner;
    if (known?.name === name) return known;
    // It may be this very one. With two queues for it, one would be forgotten.
    if (!known && this.hasUnknown)
      throw new Closed('A folder with work in it can’t be read');
    const folder = known?.folder ?? randomUUID();
    const sealed = await this.#keychain.encryptStringAsync(
      JSON.stringify({ account, workspace, name })
    );
    makeFolder(this.#root);
    makeFolder(this.#path(folder));
    writeWhole(this.#path(folder, OWNER), sealed);
    return { folder, account, workspace, name };
  }

  async open(owner: Folder): Promise<Files> {
    const { folder } = owner;
    // The outbox first: if that one can't be opened, nothing else may go.
    const outbox = await this.#file(owner, UNSENT, (path, key) =>
      this.#create(path, key, owner)
    );
    try {
      const make = (path: string, key: Buffer) =>
        createDatabase(path, key, folder, (db) => {
          fillCache(db);
          this.#mark(db, owner);
        });
      let cache: Db;
      try {
        cache = await this.#file(owner, CACHE, make);
      } catch (error) {
        if (error instanceof Closed || !isDamage(error)) throw error;
        this.dropCache(folder);
        cache = await this.#file(owner, CACHE, make);
      }
      this.#open.add(folder);
      return { cache, outbox };
    } catch (error) {
      outbox.close();
      throw error;
    }
  }

  async #file(
    owner: Folder,
    name: string,
    make: (path: string, key: Buffer) => void
  ): Promise<Db> {
    const [path, keyPath] = [`${name}.db`, `${name}.key`].map((file) =>
      this.#path(owner.folder, file)
    ) as [string, string];
    const found = await readKey(keyPath, this.#keychain);
    let key: Buffer;
    if (found.state === 'good') key = found.key;
    else {
      // A file without its key may still be all that is left of somebody's
      // work. Only a cache is made anew.
      if (found.state !== 'missing' && name !== CACHE)
        throw new Closed('Its key can’t be read');
      if (found.state === 'refused' || found.state === 'foreign')
        throw new Closed('Its key can’t be read now');
      if (isThere(path)) {
        if (name !== CACHE) throw new Closed('Its key is not there');
        this.dropCache(owner.folder);
      }
      key = newKey();
      writeWhole(keyPath, await sealKey(key, this.#keychain));
    }
    if (!isThere(path)) make(path, key);
    const db = openDatabase(path, key);
    try {
      const format = Number(meta(db, 'synced'));
      if (
        format !== FORMAT ||
        meta(db, 'account') !== owner.account ||
        meta(db, 'workspace') !== owner.workspace
      )
        throw new Closed('It is not of this account, or of a newer app');
      if (db.pragma('quick_check', { simple: true }) !== 'ok')
        throw Object.assign(new Error('damaged'), { code: 'SQLITE_CORRUPT' });
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  #mark(db: Db, { account, workspace }: Owner): void {
    setMeta(db, 'synced', FORMAT);
    setMeta(db, 'account', account);
    setMeta(db, 'workspace', workspace);
  }

  /** Under another name first, so half of a file never counts. */
  #create(path: string, key: Buffer, owner: Owner): void {
    const partial = `${path}.partial`;
    for (const end of ['', '-journal', ...LOGS]) remove(partial + end);
    closeSync(openSync(partial, 'wx', 0o600));
    chmodSync(partial, 0o600);
    const db = openDatabase(partial, key);
    try {
      db.transaction(() => {
        db.exec(OUTBOX);
        this.#mark(db, owner);
      })();
      closeWhole(db);
    } catch (error) {
      db.close();
      throw error;
    }
    flush(partial);
    moveNew(partial, path);
    flush(dirname(path));
  }

  /** What the server has as well. Close it first. */
  dropCache(folder: string): void {
    for (const name of filesOf(CACHE)) remove(this.#path(folder, name));
  }

  /** From here on its deletion is decided, and the next start finishes it. */
  mark(folder: string): void {
    if (isThere(this.#path(folder)))
      writeWhole(this.#path(folder, LEAVING), '');
  }
  isLeaving(folder: string): boolean {
    return isThere(this.#path(folder, LEAVING));
  }
  unmark(folder: string): void {
    remove(this.#path(folder, LEAVING));
  }

  /** All of one account and workspace, after its sign-out was confirmed. */
  removeWhole(folder: string): void {
    this.#open.delete(folder);
    if (!isThere(this.#path(folder))) return;
    this.mark(folder);
    for (const name of [
      ...filesOf(CACHE),
      ...filesOf(UNSENT),
      OWNER,
      `${OWNER}.partial`,
      `${LEAVING}.partial`,
      LEAVING,
    ])
      remove(this.#path(folder, name));
    // Something else in it is not ours to delete.
    if (namesIn(this.#path(folder)).length === 0) {
      rmdirSync(this.#path(folder));
      flush(this.#root);
    }
  }
}
