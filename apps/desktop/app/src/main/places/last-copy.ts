import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { outOfBackups } from '../out-of-backups.ts';
import type { CopyKey } from './copy-key.ts';
import { LAST_MS, type LastRead } from './last-reads.ts';
import type { Workspace } from './online.ts';

/** Counted from the last time that the website named the workspaces. */
export const COPY_LASTS_MS = LAST_MS;
const WAIT_MS = 5_000;
/** The system may take this long to say that the folder is out of the backups. */
const LIMIT_MS = 10_000;
const MOST_BYTES = 12 * 1024 * 1024;
const VERSION = 'last-reads 1';
const END = '.copy';
const NONCE = 12;
const TAG = 16;

export type Copied = {
  /** When the website named these workspaces last. */
  at: number;
  workspaces: readonly Workspace[];
  reads: readonly LastRead[];
};
type Key = { name: string; bytes: Buffer };

export function keyFrom(value: string | null): Key | null {
  const [, name, key] = /^([\da-f]{32})\.([\w-]{43})$/.exec(value ?? '') ?? [];
  if (!name || !key) return null;
  return { name, bytes: Buffer.from(key, 'base64url') };
}
const textOf = ({ name, bytes }: Key) =>
  `${name}.${bytes.toString('base64url')}`;
/** A file that belongs elsewhere doesn't open, also with the right key. */
const about = ({ name }: Key, person: string) =>
  Buffer.from(JSON.stringify([VERSION, name, person]));

export function sealed(key: Key, person: string, copied: Copied): Buffer {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv('aes-256-gcm', key.bytes, nonce);
  cipher.setAAD(about(key, person));
  const text = Buffer.concat([
    cipher.update(JSON.stringify(copied), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), text]);
}
export function opened(key: Key, person: string, file: Buffer): Copied {
  const nonce = file.subarray(0, NONCE);
  const cipher = createDecipheriv('aes-256-gcm', key.bytes, nonce, {
    authTagLength: TAG,
  });
  cipher.setAAD(about(key, person));
  cipher.setAuthTag(file.subarray(NONCE, NONCE + TAG));
  const text = Buffer.concat([
    cipher.update(file.subarray(NONCE + TAG)),
    cipher.final(),
  ]);
  return JSON.parse(text.toString('utf8')) as Copied;
}

/** Whatever waits behind it goes on, also if this never ends. */
async function atMost(ms: number, work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error('It took too long')), ms);
  });
  try {
    await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const isYoung = (then: number): boolean => {
  const age = Date.now() - then;
  return age >= 0 && age < COPY_LASTS_MS;
};
/** The website's answers count from when they came, and not from the copy. */
const youngOf = ({ at, workspaces, reads }: Copied): Copied => {
  const young = reads.filter(({ snapshot }) => isYoung(snapshot.at));
  return { at, workspaces, reads: young };
};

/**
 * What the pages of workspaces have read last, for the time after a restart. It
 * is only for display. Losing it loses nothing, so whatever is wrong with it
 * deletes it, and no fault of it says what it holds.
 */
export class LastCopy {
  readonly #folder: string;
  readonly #exclude: (folder: string) => Promise<void>;
  readonly #wait: number;
  readonly #limit: number;
  /** One step at a time, so a late write never comes after a deletion. */
  #turn: Promise<unknown> = Promise.resolve();
  #timer: NodeJS.Timeout | null = null;
  /** What was asked for before this counts no more. */
  #round = 0;
  /** Of these keys it is certain that nobody can read them on the disk. */
  readonly #hidden = new Set<string>();
  #isExcluded = false;
  /** Counts the folders. Another one is in the backups at first. */
  #made = 0;
  #isLeaving = false;
  #again: () => void = () => {};

  constructor(
    folder: string,
    { exclude = outOfBackups, wait = WAIT_MS, limit = LIMIT_MS } = {}
  ) {
    this.#wait = wait;
    this.#limit = limit;
    this.#folder = folder;
    this.#exclude = exclude;
  }

  #next<Value>(step: () => Promise<Value>): Promise<Value> {
    const mine = this.#turn.then(step, step);
    this.#turn = mine.catch(() => {});
    return mine;
  }
  #path({ name }: Key): string {
    return join(this.#folder, name + END);
  }

  /** Null: there is none for this person, or it is too old. */
  open(where: CopyKey, person: string): Promise<Copied | null> {
    return this.#next(async () => {
      let key: Key | null = null;
      try {
        key = keyFrom(await where.get());
        if (!key) return null;
        const path = this.#path(key);
        const { size } = await stat(path);
        if (size > MOST_BYTES) throw new Error('Too large');
        const copied = opened(key, person, await readFile(path));
        if (isYoung(copied.at)) return youngOf(copied);
      } catch (error) {
        const isNone = (error as NodeJS.ErrnoException).code === 'ENOENT';
        if (key && isNone) return null;
      }
      await this.#remove(where);
      return null;
    }).catch(() => null);
  }

  /**
   * Writes it in a moment. `make` gives null once it may not be written any
   * more, and is asked again right before the new file takes its place. The
   * names of the workspaces may get too old at any of these moments as well.
   */
  keep(where: CopyKey, person: string, make: () => Copied | null): void {
    if (this.#timer) return;
    const round = this.#round;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#keepNow(where, person, () => {
        const copied = round === this.#round ? make() : null;
        return copied && isYoung(copied.at) ? copied : null;
      });
    }, this.#wait);
    this.#timer.unref();
  }
  #keepNow(where: CopyKey, person: string, make: () => Copied | null): void {
    this.#next(() => this.#write(where, person, make)).catch(() =>
      console.warn('[places] The last reads were not kept')
    );
  }

  /**
   * The system may take long for this. So it runs beside the turns, and neither
   * a reading nor a deletion waits for it. `again` comes when it is done.
   */
  #leaveBackups(again: () => void): void {
    this.#again = again;
    if (this.#isLeaving) return;
    this.#isLeaving = true;
    const made = this.#made;
    const end = (isOut: boolean) => {
      this.#isLeaving = false;
      const isSame = made === this.#made;
      this.#isExcluded = isOut && isSame;
      if (isOut || !isSame) this.#again();
      else console.warn('[places] The last reads were not kept');
    };
    atMost(this.#limit * 2, this.#exclude(this.#folder)).then(
      () => end(true),
      () => end(false)
    );
  }

  async #write(
    where: CopyKey,
    person: string,
    make: () => Copied | null
  ): Promise<void> {
    if (!make()) return;
    let key = keyFrom(await where.get());
    if (!key) {
      if (!make()) return;
      key = { name: randomBytes(16).toString('hex'), bytes: randomBytes(32) };
      await where.set(textOf(key));
    }
    const secret = key.bytes.toString('base64url');
    if (!this.#hidden.has(key.name)) {
      if (!(await where.isHidden(secret).catch(() => false))) {
        await this.#remove(where);
        throw new Error('The key can be read on the disk');
      }
      this.#hidden.add(key.name);
    }
    // Somebody else may have deleted it, and then this is another one.
    if (await mkdir(this.#folder, { recursive: true, mode: 0o700 }))
      this.#isAnother();
    if (!this.#isExcluded) {
      await chmod(this.#folder, 0o700);
      this.#leaveBackups(() => this.#keepNow(where, person, make));
      return;
    }
    const copied = make();
    if (!copied) return;
    const path = this.#path(key);
    const beside = `${path}.new`;
    await rm(beside, { force: true });
    try {
      const file = sealed(key, person, youngOf(copied));
      if (file.length > MOST_BYTES) return;
      await writeFile(beside, file, { mode: 0o600, flag: 'wx' });
      // A lock, a sign-out or another account may have come meanwhile.
      if (make()) await rename(beside, path);
    } finally {
      await rm(beside, { force: true });
    }
  }

  /** Nothing that waits is written any more. What is on the disk stays. */
  pause(): void {
    this.#round += 1;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** Something in it may not stay. It goes at once, and the rest comes again. */
  drop(): Promise<void> {
    this.pause();
    return this.#next(() => this.#removeFiles());
  }
  async #removeFiles(): Promise<void> {
    await rm(this.#folder, { recursive: true, force: true });
    this.#isAnother();
  }
  #isAnother(): void {
    this.#isExcluded = false;
    this.#made += 1;
  }

  /**
   * The key first, and then every file, also one whose key is gone. "Delete
   * everything on this Mac" has to call this too, in the same change that gives
   * it a button (`this-mac/everything-ask.ts`).
   */
  forget(where: CopyKey): Promise<void> {
    this.pause();
    return this.#next(() => this.#remove(where));
  }
  async #remove(where: CopyKey): Promise<void> {
    try {
      await where.remove();
    } finally {
      await this.#removeFiles();
    }
  }

  /** At the start: files that no key of this account opens. */
  tidy(where: CopyKey): Promise<void> {
    return this.#next(async () => {
      const names = await readdir(this.#folder).catch(() => []);
      if (names.length === 0) return;
      const key = keyFrom(await where.get());
      for (const name of names)
        if (!key || name !== key.name + END)
          await rm(join(this.#folder, name), { recursive: true, force: true });
    });
  }
}
