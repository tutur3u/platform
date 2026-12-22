import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { writePrivateFile } from '../server/token';
import { type LockOptions, withFileLockAsync } from './file-lock';
import { GENERATION } from './generations';

/**
 * How to end a removal on a computer whose keychain holds no copy of the key. The
 * confirmation names one removal by its id, shown by `bun run lumen keys`.
 */
export const CLEAR_PENDING = 'bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy';

/** The service every Lumen keychain entry is stored under. */
export const KEYCHAIN_SERVICE = 'com.tutur3u.lumen';

/** The shape of a removal id. */
export const REMOVAL_ID = /^[0-9a-f]{16}$/;

export const removalPending = (
  detail = 'This key is still being removed from the system keychain. Unlock the keychain and try again. ' +
    'If this computer has no keychain copy of the key, find the removal id with `bun run lumen keys`, then run: ' +
    CLEAR_PENDING
) => new LumenError('key_removal_pending', 409, detail);

/** A confirmation given for one removal never ends another. */
export const removalChanged = () =>
  new LumenError(
    'removal_changed',
    409,
    'That removal is no longer the one waiting for this key, so nothing was changed. Run `bun run lumen keys` ' +
      'and confirm the removal shown there only if the keychain holds no copy of the key.'
  );

/**
 * A removal recorded by this data folder at another location (it was moved or
 * copied) never deletes a keychain entry from here, and the message gives only a
 * local way out: clear-pending changes this folder's record of removals and key
 * file, nothing in the keychain. Only the other location's keychain id, never a
 * path or a whole account, is named.
 */
export const removalInOtherFolder = (name: string, account: string, id: string) =>
  new LumenError(
    'removal_in_other_folder',
    409,
    `This key's removal was started when this data folder was at another location (keychain id ` +
      `${account.slice(0, 16)}), so Lumen does not finish it from here and changes nothing in the keychain ` +
      `(service ${KEYCHAIN_SERVICE}). To end it for this folder, which changes only this folder's record of ` +
      `removals and its key file, run: ` +
      CLEAR_PENDING.replace('<name>', name).replace('<id>', id)
  );

const damaged = () =>
  removalPending(
    'The record of unfinished key removals (key-removals.json) is damaged. No key was used. Deleting the file ' +
      'loses the names of those removals, so a key they were removing can come back from the keychain.'
  );

/**
 * A record in the format of development builds, `{"names": [...]}`, names keys being
 * removed but not the keychain entry each removal deletes. Lumen never fills one in
 * with an entry of its own choosing, so such a record is left as written and no key
 * is used until it is ended by hand.
 */
const legacyRecord = () =>
  removalPending(
    'The record of unfinished key removals (key-removals.json) was written by a development build of Lumen. It ' +
      'names the keys being removed but not which keychain entries to delete, so Lumen finishes none of them and ' +
      'uses no key. The README says how to end it by hand.'
  );

/** One removal that the system keychain has not confirmed. */
export interface Removal {
  /** Tells this removal apart from a later removal of the same key. */
  id: string;
  /** Whether the key is gone from the key file. */
  fileDone: boolean;
  /**
   * The exact keychain account this removal deletes, recorded when it began. A
   * resumed removal deletes this entry and never one worked out again later.
   */
  account: string;
  /**
   * Set while a save is not yet confirmed: the generation of the key saved before, which
   * is recorded again when this removal of the save's new entry is finished or ended,
   * if the new entry's generation is still the recorded one.
   */
  restore?: string;
}

/**
 * The keys whose removal from the system keychain has not been confirmed, each
 * with the id of that removal and whether its key file part is done. It holds
 * names and ids only, never a key, and lives outside both key stores, so it
 * survives a restart and a change of store. A record that cannot be read blocks
 * every key rather than none. Every change is made by a caller that holds the
 * key file lock, and takes this record's own lock inside it.
 */
export class PendingRemovals {
  private readonly path: string;
  private readonly lockPath: string;

  /**
   * `sameFolder` throws when the folder at `home` is no longer the one the caller
   * opened. It is called once this record's lock is held, before the record is read
   * or written: a change made after a keychain call that outlasted the folder at its
   * path stops there instead of writing into the folder put in its place.
   */
  constructor(
    home: string,
    private readonly options: LockOptions = {},
    private readonly sameFolder: () => void = () => {}
  ) {
    this.path = join(home, 'key-removals.json');
    this.lockPath = `${this.path}.lock`;
  }

  /**
   * Throws `key_removal_pending` when the record cannot be read, or is in the legacy
   * format and names any key. A legacy record that names none holds no removal.
   */
  entries(): Map<string, Removal> {
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw damaged();
    }
    try {
      const parsed = JSON.parse(text) as { removals?: unknown };
      const legacy = legacyNames(parsed);
      if (legacy?.length === 0) return new Map();
      if (legacy) throw legacyRecord();
      // Exactly `{"removals": [...]}`: a record that also holds anything else is refused.
      if (Object.keys(parsed).length === 1 && Array.isArray(parsed.removals) && parsed.removals.every(isEntry)) {
        return new Map(
          parsed.removals.map((entry) => [
            entry.name,
            {
              id: entry.id,
              fileDone: entry.fileDone,
              account: entry.account,
              ...(entry.restore === undefined ? {} : { restore: entry.restore }),
            },
          ])
        );
      }
    } catch (error) {
      if (error instanceof LumenError) throw error;
      // Falls through to the refusal below.
    }
    throw damaged();
  }

  /** Whether the record is in the legacy format. */
  isLegacy() {
    try {
      return legacyNames(JSON.parse(readFileSync(this.path, 'utf8'))) !== null;
    } catch {
      return false;
    }
  }

  names(): Set<string> {
    return new Set(this.entries().keys());
  }

  has(name: string) {
    return this.entries().has(name);
  }

  /**
   * Records a new removal of `name` from keychain entry `account`, replacing any
   * earlier one, and returns its id.
   */
  async begin(name: string, account: string) {
    const id = newRemovalId();
    await this.change((entries) => entries.set(name, { id, fileDone: false, account }));
    return id;
  }

  /**
   * Records, in one write, a removal of `account`, a save's new keychain entry, with
   * `restore`, the generation of the key that save replaces. Its key file part is done
   * (the key file is not involved). It replaces any earlier removal of `name`, and its
   * id is returned. Whatever step the save stops at before `narrow`, finishing or
   * ending this removal records `restore` again.
   */
  async beginRestoring(name: string, account: string, restore: string) {
    const id = newRemovalId();
    await this.change((entries) => entries.set(name, { id, fileDone: true, account, restore }));
    return id;
  }

  /**
   * Once the keychain has confirmed a save's new key: replaces removal `id` of `name`,
   * in one write, with a removal of `account`, the entry that save replaces, with nothing
   * to record again. Returns the new removal's id. Throws `removal_changed`, writing
   * nothing, when removal `id` is no longer the one waiting for `name`.
   */
  async narrow(name: string, id: string, account: string) {
    const narrowed = newRemovalId();
    await this.change((entries) => {
      if (entries.get(name)?.id !== id) throw removalChanged();
      entries.set(name, { id: narrowed, fileDone: true, account });
    });
    return narrowed;
  }

  /** Notes that removal `id` of `name` is done in the key file. */
  markFileDone(name: string, id: string) {
    return this.change((entries) => {
      const entry = entries.get(name);
      if (entry?.id === id) entries.set(name, { ...entry, fileDone: true });
    });
  }

  /** Ends removal `id` of `name`. A later removal of the same key is left alone. */
  finish(name: string, id: string) {
    return this.change((entries) => {
      if (entries.get(name)?.id === id) entries.delete(name);
    });
  }

  /** Waits for the record's lock without blocking, so a server goes on serving meanwhile. */
  private change(edit: (entries: Map<string, Removal>) => void) {
    return withFileLockAsync(
      this.lockPath,
      async () => {
        this.sameFolder();
        const entries = this.entries();
        edit(entries);
        this.write(entries);
      },
      this.options
    );
  }

  /** Replaces the record. The caller holds this record's lock. */
  private write(entries: Map<string, Removal>) {
    const removals = [...entries]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, entry]) => ({
        name,
        id: entry.id,
        fileDone: entry.fileDone,
        account: entry.account,
        ...(entry.restore === undefined ? {} : { restore: entry.restore }),
      }));
    writePrivateFile(this.path, `${JSON.stringify({ removals })}\n`);
  }
}

const newRemovalId = () => randomBytes(8).toString('hex');

/**
 * The names in a record of the legacy format: an object whose only property is
 * `names`, an array of distinct strings, possibly empty. Null for anything else.
 */
function legacyNames(parsed: unknown): string[] | null {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  const names = (parsed as { names?: unknown }).names;
  if (keys.length !== 1 || keys[0] !== 'names' || !Array.isArray(names)) return null;
  if (!names.every((name) => typeof name === 'string') || new Set(names).size !== names.length) return null;
  return names;
}

function isEntry(value: unknown): value is { name: string } & Removal {
  const entry = value as {
    name?: unknown;
    id?: unknown;
    fileDone?: unknown;
    account?: unknown;
    restore?: unknown;
  } | null;
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof entry.name === 'string' &&
    typeof entry.id === 'string' &&
    typeof entry.fileDone === 'boolean' &&
    typeof entry.account === 'string' &&
    (entry.restore === undefined || (typeof entry.restore === 'string' && GENERATION.test(entry.restore))) &&
    // Exactly `<16 hex>:<name>:<16 hex generation>`, as Lumen writes it, or `<16 hex>:<name>`,
    // as earlier builds did; anything else is never acted on.
    /^[0-9a-f]{16}:/.test(entry.account) &&
    (entry.account.slice(17) === entry.name ||
      (entry.account.slice(17, 18 + entry.name.length) === `${entry.name}:` &&
        GENERATION.test(entry.account.slice(18 + entry.name.length))))
  );
}
