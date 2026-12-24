import { existsSync, realpathSync } from 'node:fs';
import { LumenError } from '../errors';
import { withFileLockAsync } from './file-lock';
import { FileSecretStore, type FileStoreOptions } from './file-store';
import { KeyGenerations, newGeneration } from './generations';
import { DEFAULT_SLOT, KeySlots, slotChanged, storageName } from './key-slots';
import { KEYCHAIN_SERVICE, PendingRemovals, type Removal, removalChanged, removalInOtherFolder, removalPending } from './pending-removals';
import { BackgroundKeys } from './background-keys';
import { type KeyAccess, KeyReads, type KeyUse } from './key-reads';
import { keyStatus } from './key-status';
import { changeRunning, noteChange } from './keychain-changes';
import { idOfCanonical, incarnationOf, type Keychain, keychains, offKeychain, stillThere } from './keychain-access';
import { QuietKeychain } from './quiet-keychain';
import { knownSecret as known, registerSecret } from './redact';
import { cleanValue, dataFolderChanged, isKeychainOff, keyChanged, keyChangeRunning, keychainMode, keychainOff, keychainUnavailable,
  keyNotSaved, otherRemovalWaiting } from './store-errors';

export { homeId, type Keychain, keychains } from './keychain-access';
export { cleanValue, dataFolderChanged, keyChangeRunning, keychainMode, keyNotSaved, otherRemovalWaiting } from './store-errors';

export const SECRETS = [
  { name: 'openai', label: 'OpenAI' },
  { name: 'anthropic', label: 'Anthropic' },
  { name: 'google', label: 'Google Gemini' },
  { name: 'tuturuuu-ai', label: 'Tuturuuu AI Studio' },
  { name: 'firecrawl', label: 'Firecrawl', background: false }, // Only a person's own request uses it.
] as const;

export type SecretName = string;
/** What a removal did: `removed: false` when there was no key to remove, in either store. */
export type Removed = { keychainChecked: boolean; removal?: string; removed?: false };
export type Backend = 'keychain' | 'file';

const SERVICE = KEYCHAIN_SERVICE;

/**
 * Keys live in the system keychain. A file is used only after the user chooses
 * it: when the keychain fails, Lumen stops instead of quietly writing a file.
 */
export class SecretStore {
  private readonly file: FileSecretStore;
  /** Keys whose removal from the keychain is not confirmed. None of them is used. */
  private readonly pending: PendingRemovals;
  /** The keychain generation of each key kept in the keychain; see `KeyGenerations`. */
  private readonly generations: KeyGenerations;
  private readonly names: Set<string>;
  /** The labeled keys of each provider and the one in use; see `KeySlots`. */
  readonly slots: KeySlots;
  private readonly keychain: Keychain;
  /** Which keys background work may use; see `BackgroundKeys`. */
  readonly background: BackgroundKeys;
  /** Whether the system keychain is turned off with LUMEN_KEYCHAIN=off. */
  readonly keychainSetting: 'on' | 'off';
  /** This data folder's name in the keychain; see `homeId`. */
  readonly homeId: string;
  /**
   * The data folder's canonical path, resolved once here. The keychain id, the key
   * file, its lock and the record of removals all come from it, so a link to the
   * folder that is pointed elsewhere while Lumen runs cannot move any one of them.
   */
  readonly dir: string;
  /**
   * The device and inode of the folder at `dir` when the store opened. A folder put
   * at that path later, or a link to another folder, has others, and is never used.
   */
  private readonly incarnation: string;

  constructor(
    home: string,
    keychain?: Keychain,
    readonly definitions: readonly { name: string; label: string; background?: false }[] = SECRETS,
    private readonly fileOptions: FileStoreOptions = {},
    /** The keychain keys read in this run, in memory only; see `KeyReads`. */
    private readonly reads = new KeyReads()
  ) {
    // A keychain passed in (tests) wins; otherwise the setting picks it.
    this.keychainSetting = keychain ? 'on' : keychainMode();
    this.keychain = keychain ?? (this.keychainSetting === 'off' ? offKeychain : keychains.system());
    this.dir = realpathSync.native(home);
    this.incarnation = incarnationOf(this.dir);
    this.homeId = idOfCanonical(this.dir);
    this.file = new FileSecretStore(this.dir, fileOptions);
    this.pending = new PendingRemovals(this.dir, fileOptions, () => this.sameFolder());
    this.generations = new KeyGenerations(this.dir);
    this.names = new Set(definitions.map((item) => item.name));
    this.slots = new KeySlots(this.dir, this.names);
    this.background = new BackgroundKeys(this.dir, definitions.filter((item) => item.background ?? true).map((item) => item.name), reads, this.keychain instanceof QuietKeychain ? this.keychain : null,
      (name) => (this.backend === 'file' ? null : this.savedAccount(name)));
  }

  /**
   * The key a provider's name stands for: the one the user chose for it, or none when
   * no key is chosen. Every call to a provider reads its key through this.
   */
  private resolve(provider: SecretName): string | null {
    this.check(provider);
    if (!this.names.has(provider)) return provider;
    const { active } = this.slots.of(provider);
    return active ? storageName(provider, active) : null;
  }

  /** Whether these keys may be used, and whose they are. A project answers for itself; see `ProjectKeys`. */
  readonly allowed: boolean = true;
  of(_name: string): SecretStore { return this; }

  /** Those who must hear which providers lose their key before one is removed. When one of them throws, none is. */
  readonly leaving = new Set<(providers: string[]) => void>();

  /** The storage name of the key in use for `provider`, or null; reads no key. */
  inUse(provider: SecretName) {
    return this.resolve(provider);
  }

  /** The key in use for `provider`, or null. Read only when a request to that provider is about to be sent. */
  async get(provider: SecretName, use: KeyUse = 'person') {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const name = this.resolve(provider);
      if (!name) return null;
      const value = await this.getStored(name, use);
      // Another key may have been chosen while the system waited for an answer.
      if (this.resolve(provider) !== name) continue;
      if (value && use === 'person') this.background.used(name, value);
      return value;
    }
    throw keyChanged();
  }

  /** Whether `value` is still the key in use for `provider`, asked right before it is sent. Throws when `use` was ended meanwhile. Reads no keychain. */
  isCurrent(provider: SecretName, value: string, use: KeyUse = 'person') {
    this.sameFolder();
    const name = this.resolve(provider);
    if (!name || this.removalWaiting(name)) return false;
    if (use === 'background') this.background.checkNotEnded(name);
    if (this.backend === 'file') return this.file.read()[name] === value;
    const account = this.savedAccount(name);
    return account !== null && this.reads.value(name, account) === value;
  }

  /** What this run knows of the key stored under `name`; null when no keychain entry of it is recorded. Reads no key. */
  accessOf(name: SecretName): KeyAccess | null {
    if (this.backend === 'file' || this.keychainSetting === 'off') return null;
    const account = this.savedAccount(name);
    return account ? this.reads.access(name, account) : null;
  }

  /** Whether `provider` has a key in use. */
  async has(provider: SecretName) {
    const name = this.resolve(provider);
    return name ? this.hasStored(name) : false;
  }

  /**
   * Saves the key in use for `provider`. With none chosen, its first key is saved and put
   * in use in the same hold of the key file lock.
   */
  async set(provider: SecretName, input: unknown) {
    const name = this.resolve(provider);
    if (name) return this.setStored(name, input, () => {
      if (this.resolve(provider) !== name) throw slotChanged();
    });
    await this.setStored(provider, input, () => {
      if (this.slots.of(provider).active !== null) throw slotChanged();
    }, () => this.slots.update(provider, (current) => ({ ...current, active: DEFAULT_SLOT })));
  }

  /**
   * Removes the key in use for `provider`, or a key named by its storage name, and picks no
   * other. While another key's deletion waits, a removal by provider name never reaches a
   * key it did not begin on.
   */
  async delete(provider: SecretName): Promise<Removed> {
    const name = this.resolve(provider);
    if (this.names.has(provider) && this.waitingDeletions(provider).some((item) => item !== name)) {
      throw otherRemovalWaiting();
    }
    if (!name) return { keychainChecked: true, removed: false as const };
    const owner = this.slots.owner(name);
    return this.deleteStored(name, (confirmed) => {
      if (owner) this.forgetHeld(owner.provider, owner.id, confirmed);
    });
  }

  /** What the removal of `name` that waits is, if one does; see `removalKind`. Reads no key. */
  waitingKind(name: SecretName, expectedId?: string) {
    const removal = this.removals()?.get(name);
    if (!removal || (expectedId !== undefined && removal.id !== expectedId)) return null;
    return this.removalKind(name, removal);
  }

  /** The storage names of `provider`'s keys whose own deletion waits; none when the record cannot be read. */
  waitingDeletions(provider: SecretName) {
    const own = (name: string) => name === provider || name.startsWith(`${provider}.`);
    return [...(this.removals() ?? [])]
      .filter(([name, removal]) => own(name) && this.removalKind(name, removal) === 'deletion')
      .map(([name]) => name);
  }

  /**
   * After added key `id` was removed or its removal began: it is no longer in use, and it
   * leaves the list once the removal is confirmed. Never picks another key. A first key
   * stays chosen, as before keys had names. The caller holds the key file lock.
   */
  forgetHeld(provider: string, id: string, confirmed: boolean) {
    if (id === DEFAULT_SLOT) return;
    this.slots.update(provider, (current) => ({
      active: current.active === id ? null : current.active,
      slots: confirmed ? current.slots.filter((slot) => slot.id !== id) : current.slots,
    }));
  }

  /**
   * Whether a key is stored under `name`, without reading the keychain: the key file
   * holds it, or the keychain generation of a save is recorded, and no removal of it is
   * waiting. The caller holds the key file lock.
   */
  storedHeld(name: SecretName) {
    return !this.pending.has(name) && this.recorded(name);
  }

  get backend(): Backend {
    return this.file.exists() ? 'file' : 'keychain';
  }

  /**
   * The key stored under `name` itself, for a provider's name its first key. The keychain is
   * read once per saved key and run; see `KeyReads`. For background work see `BackgroundKeys`.
   */
  async getStored(name: SecretName, use: KeyUse = 'person'): Promise<string | null> {
    const quiet = use === 'background' && this.keychainSetting === 'on';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      this.check(name);
      this.sameFolder();
      if (this.pending.has(name)) {
        if (quiet || this.reads.asksOnce) throw removalPending();
        await this.locked(() => this.finishRemoval(name));
      }
      if (this.backend === 'file') return known(this.file.read()[name]);
      const account = this.savedAccount(name);
      // A key with no generation was never saved in the keychain by this folder.
      if (!account) return null;
      const value = known(quiet ? await this.background.read(name, account)
        : await this.reads.read(name, account, () => this.keychain.get({ service: SERVICE, name: account }), existsSync(this.file.lockPath)));
      // Replaced or removed, here or by another process, while the system waited for an answer.
      if (this.backend === 'keychain' && !this.pending.has(name) && this.savedAccount(name) === account) return value;
    }
    throw keyChanged();
  }

  /**
   * Whether a key is saved, from the records on disk. The keychain is not read: that could
   * raise a prompt. A key a read of this run did not find counts as not saved.
   */
  async hasStored(name: SecretName) {
    this.check(name);
    if (this.pending.has(name)) return false;
    if (this.backend === 'file') return (await this.getStored(name)) !== null;
    this.sameFolder();
    const account = this.savedAccount(name);
    if (!account) return false;
    if (this.keychainSetting === 'off') throw keychainOff();
    return !['gone', 'unsaved'].includes(this.reads.access(name, account));
  }

  /**
   * Saves the key stored under `name`. `guard` runs first once the key file lock is held,
   * and refuses the save by throwing; `after` runs once the key is saved, still holding it.
   */
  async setStored(name: SecretName, input: unknown, guard?: () => void, after?: () => void) {
    this.check(name);
    const value = cleanValue(input);
    registerSecret(value);
    await this.locked(async () => {
      guard?.();
      // A key is never saved while an older removal of it is unfinished, so
      // finishing that removal can never delete this key.
      await this.finishRemoval(name);
      // Finishing it may have ended a named key: a save queued behind its removal is refused.
      if (!this.names.has(name) && !this.slots.owner(name)) throw slotChanged();
      guard?.();
      // The file may have been removed by another process since the backend was read.
      if (!(this.file.exists() && this.file.updateHeld((current) => (current ? { ...current, [name]: value } : null)))) {
        // A keychain account is written once and never again: each save gets a new
        // generation, and the one it replaces is removed once the new key is stored. So
        // a removal, wherever it is finished from (a restored copy of this folder
        // included), only ever deletes the key of the one save it names.
        const replaced = this.generations.get(name);
        const generation = newGeneration();
        const account = this.account(name, generation);
        // Until the keychain confirms the new key, the record of removals names, in one
        // write, the new entry to delete and the replaced generation to record again: a
        // save stopped at any step before that comes back with the key saved before.
        let id = replaced ? await this.pending.beginRestoring(name, account, replaced) : null;
        // The generation is recorded before the keychain is written, so an entry the
        // keychain holds is always one this folder can find and remove.
        this.generations.set(name, generation);
        try {
          await this.keychainChange(() =>
            this.withKeychain((keychain) => keychain.set({ service: SERVICE, name: account, value }))
          );
        } catch (error) {
          const cleared = replaced && id ? await this.keepReplaced(name, replaced, account, id) : true;
          if (!replaced) this.reads.unsaved(name, account);
          if (isKeychainOff(error)) throw error;
          throw keyNotSaved(cleared);
        }
        if (replaced && id) {
          const old = this.account(name, replaced);
          // The new key is confirmed. One write makes the removal name the replaced entry
          // instead: a save stopped from here on comes back with the new key. If the
          // removal is no longer the one this save recorded, that write is refused and
          // nothing is deleted: the waiting removal decides which key the next read uses.
          id = await this.pending.narrow(name, id, old);
          try {
            await this.keychainChange(() => this.keychain.delete({ service: SERVICE, name: old }));
          } catch (error) {
            // The new key is saved; it is used once the keychain confirms this removal.
            if (isKeychainOff(error)) throw error;
            throw removalPending(
              'The key was saved, but the system keychain did not confirm removing the key it replaces, so no ' +
                'key is used until it does. Unlock the keychain and try again.'
            );
          }
          await this.pending.finish(name, id);
        }
        this.reads.forget(name);
      }
      after?.();
    });
  }

  /**
   * Removes the key from both places it could be. The removal is recorded, with
   * an id, before anything is removed; it notes when the key file no longer
   * holds the key, and is cleared only once the keychain confirms the delete.
   * Until then no copy of this key is used, from either store. The key file lock
   * is held throughout, keychain call included.
   */
  async deleteStored(
    name: SecretName,
    after?: (confirmed: boolean) => void
  ): Promise<Removed> {
    this.check(name);
    // `after` runs in the same hold of the key file lock as the removal: once it is
    // confirmed, or once it is waiting (also when the keychain call failed), so no other
    // key change sees the removal without its effect on the list of keys.
    return this.locked(async () => {
      let result: Removed;
      try {
        result = await (async () => {
          const usingFile = this.backend === 'file';
          // A waiting removal of a failed save's new entry belongs to that save, not to a
          // removal of this key: it is finished first, recording the key saved before again,
          // and that key is then removed like any other. Until the keychain confirms it,
          // nothing is removed and the removal is not reported done.
          // So is the entry of a generation a later save replaced: it is removed first, and
          // the key stored now is then removed as well, so neither is left behind.
          const earlier = this.pending.entries().get(name);
          if (earlier && this.removalKind(name, earlier) !== 'deletion') await this.finishRemoval(name);
          // A removal already waiting keeps the keychain entry it recorded, so removing
          // again never swaps it for this location's entry and reports a false completion.
          const waiting = this.pending.entries().get(name);
          // Refused before anything is written: the record and the key file stay as they are.
          if (waiting) this.refuseOtherFolder(name, waiting);
          const generation = waiting ? null : this.generations.get(name);
          const account = waiting?.account ?? (generation ? this.account(name, generation) : null);
          if (!account) {
            // The keychain holds no generation of this key from this folder. Without a copy
            // in the key file either, the answer says nothing was removed.
            return this.removeFromFile(name) ? { keychainChecked: true } : { keychainChecked: true, removed: false as const };
          }
          const id = await this.pending.begin(name, account);
          // The generation ends as its removal begins: a later save gets a new one.
          this.endGeneration(name, account);
          this.removeFromFile(name);
          await this.pending.markFileDone(name, id);
          try {
            await this.keychainChange(() =>
              this.withKeychain((keychain) => keychain.delete({ service: SERVICE, name: account }))
            );
          } catch (error) {
            // With the file store the keychain may not exist on this machine at all.
            if (!usingFile) throw error;
            return { keychainChecked: false, removal: id };
          }
          await this.pending.finish(name, id);
          return { keychainChecked: true };
        })();
      } catch (error) {
        // The removal failed: it is waiting, or nothing was changed. Its own error is the one reported.
        if (after && this.removalWaiting(name)) {
          try {
            after(false);
          } catch {}
        }
        throw error;
      }
      after?.(result.keychainChecked && !this.removalWaiting(name));
      return result;
    });
  }

  /**
   * After a save's keychain write failed: generation `replaced` is recorded again, so
   * the key saved before stays in use. Removal `id` already names the new account,
   * which a failed write may have stored anyway, and `replaced`; that entry is deleted
   * now if the keychain allows, or when the removal is next finished. Returns whether
   * it is gone. The caller holds the key file lock.
   */
  private async keepReplaced(name: SecretName, replaced: string, account: string, id: string) {
    this.generations.set(name, replaced);
    try {
      await this.keychainChange(() => this.keychain.delete({ service: SERVICE, name: account }));
    } catch {
      // The removal waits: the next read or save finishes it.
      return false;
    }
    await this.pending.finish(name, id);
    return true;
  }

  /**
   * Completes a pending removal: the key file part first, if it is not done,
   * then the keychain, and only then the record. Refuses to go on otherwise.
   * The caller holds the key file lock.
   */
  private async finishRemoval(name: SecretName) {
    const removal = this.pending.entries().get(name);
    if (!removal) return;
    this.refuseOtherFolder(name, removal);
    const deletion = this.removalKind(name, removal) === 'deletion';
    this.endGeneration(name, removal.account, removal.restore);
    if (!removal.fileDone) {
      this.removeFromFile(name);
      await this.pending.markFileDone(name, removal.id);
    }
    try {
      await this.keychainChange(() => this.keychain.delete({ service: SERVICE, name: removal.account }));
    } catch (error) {
      // With the keychain off, the removal is never treated as confirmed.
      if (isKeychainOff(error)) throw error;
      throw removalPending();
    }
    await this.pending.finish(name, removal.id);
    if (deletion) this.forgetDeleted(name);
  }

  /**
   * What waiting removal `removal` of `name` is: a failed save's leftover entry (`restore`),
   * the entry of a generation a later save replaced while that save's key is still the one
   * stored (`retired`), or the removal of the key itself (`deletion`). Only a deletion ends a
   * named key; the other two leave the key that is stored now.
   */
  private removalKind(name: SecretName, removal: Removal): 'restore' | 'retired' | 'deletion' {
    if (removal.restore) return 'restore';
    const generation = this.generations.get(name);
    return generation && removal.account !== this.account(name, generation) ? 'retired' : 'deletion';
  }

  /** After the deletion of `name` is confirmed: a named key leaves the list. Holding the key file lock. */
  private forgetDeleted(name: SecretName) {
    try {
      const owner = this.slots.owner(name);
      if (owner) this.forgetHeld(owner.provider, owner.id, true);
    } catch {}
  }

  /** Runs a keychain call that is made under the key file lock; see `noteChange`. */
  private keychainChange<T>(run: () => Promise<T>) {
    return noteChange(this.file.lockPath, run);
  }

  /** Removes `name` from the key file, if there is one. The caller holds the key file lock. */
  private removeFromFile(name: SecretName) {
    if (!this.file.exists()) return false;
    return this.file.updateHeld((current) => {
      if (!current || !(name in current)) return null;
      const { [name]: _removed, ...rest } = current;
      return rest;
    });
  }

  /**
   * Finishes waiting deletion `id` of `name`, and nothing else: with none waiting nothing is
   * changed (`finished: false`), and another removal, or one that is not a deletion, is refused.
   */
  async retryDeletion(name: SecretName, id: string): Promise<{ finished: boolean }> {
    return this.locked(async () => {
      if (this.pending.isLegacy()) throw removalChanged();
      const removal = this.pending.entries().get(name);
      if (!removal) return { finished: false };
      if (removal.id !== id || this.removalKind(name, removal) !== 'deletion') throw removalChanged();
      await this.finishRemoval(name);
      return { finished: true };
    });
  }

  /**
   * Ends pending removal `id` of `name` without the keychain, for a computer where
   * the keychain cannot be used. The caller must have confirmed that the keychain
   * holds no copy of the key, since that copy would be used again. The confirmation
   * covers that one removal: if another removal of the key is waiting by the time
   * the lock is held, nothing is touched. The key file part of the removal is done
   * first, so the old file copy cannot come back. The keychain entry the removal named
   * is never deleted here; it is returned, with whether the removal was started at
   * another location of the folder, so it is never left unnamed.
   */
  async clearPendingRemoval(name: SecretName, id: string): Promise<{ keptAccount: string; otherLocation: boolean }> {
    this.check(name);
    return this.locked(async () => {
      // A legacy record has no ids, so no confirmation can match it. It is refused
      // as it is: a rejected confirmation writes nothing.
      if (this.pending.isLegacy()) throw removalChanged();
      const removal = this.pending.entries().get(name);
      if (!removal) throw new LumenError('removal_not_pending', 409, 'No removal of this key is waiting.');
      if (removal.id !== id) throw removalChanged();
      const deletion = this.removalKind(name, removal) === 'deletion';
      this.endGeneration(name, removal.account, removal.restore);
      if (!removal.fileDone) {
        this.removeFromFile(name);
        await this.pending.markFileDone(name, removal.id);
      }
      await this.pending.finish(name, removal.id);
      // A named key whose own removal ends here leaves the list. A failed save's leftover
      // or a replaced generation is not that key's removal: the key stored now stays.
      if (deletion) this.forgetDeleted(name);
      // The removal ends here, but the keychain entry it named stays.
      return { keptAccount: removal.account, otherLocation: !this.ownAccount(name, removal.account) };
    });
  }

  /**
   * Runs `run` holding the key file lock; the removal record's lock is only ever
   * taken inside it. Two keychain calls run inside it, a removal's delete and a
   * save's write; a keychain read never does.
   */
  private locked<T>(run: () => Promise<T>) {
    // Checked before the lock is taken, so nothing is created in another folder, and
    // again once it is held, for a folder replaced while this change waited.
    try {
      this.sameFolder();
    } catch (error) {
      return Promise.reject(error);
    }
    return withFileLockAsync(
      this.file.lockPath,
      async () => {
        this.sameFolder();
        return run();
      },
      this.fileOptions
    ).catch((error) => {
      // The lock is held by a key change of this process whose keychain call has not answered.
      if (error instanceof LumenError && error.code === 'key_file_busy' && changeRunning(this.file.lockPath)) {
        throw keyChangeRunning();
      }
      throw error;
    });
  }

  async useFile() { await this.locked(async () => { this.file.updateHeld((current) => (current ? null : {})); }); }

  /** What of this folder's own cannot be read, so nobody can tell which keys are saved here: the key file or the record of keys in the keychain. */
  unreadable(): 'file' | 'record' | null {
    let what: 'file' | 'record' = 'file';
    try {
      if (this.file.exists()) this.file.read();
      else { what = 'record'; this.generations.entries(); }
      return null;
    } catch { return what; }
  }

  /** Begins an empty key file when this one cannot be read; see `setAsideHeld`. */
  async startOver() { await this.locked(async () => { if (this.unreadable() === 'file') this.file.setAsideHeld(); }); }

  /** Deletes the file and every key in it. */
  async useKeychain() {
    if (this.keychainSetting === 'off') throw keychainOff();
    await this.locked(async () => this.file.removeHeld());
  }

  /** Which keys are set; see `keyStatus`. Values never leave this class except to make a call. */
  status() { return keyStatus(this); }

  /** The waiting removals, or null when their record cannot be read. */
  removals(): Map<string, Removal> | null {
    try {
      return this.pending.entries();
    } catch {
      return null;
    }
  }

  /** The keychain id of the other location removal `removal` of `name` was recorded at, if it was. */
  otherFolder(name: SecretName, removal: Removal | undefined) {
    return removal && !this.ownAccount(name, removal.account) ? removal.account.slice(0, 16) : null;
  }

  /**
   * Whether a key may be saved under `name`, from records that hold no key: neither the
   * keychain nor the key file is read. With the key file, only a waiting removal says no.
   * A waiting removal, or a record of removals that cannot be read, counts as none saved.
   */
  savedOnRecord(name: SecretName) {
    this.check(name);
    if (this.removalWaiting(name)) return false;
    try {
      return this.backend === 'file' || this.generations.get(name) !== null;
    } catch {
      return false;
    }
  }

  /** Whether a save of `name` is recorded, without reading the keychain or the record of removals. */
  recorded(name: SecretName) {
    try {
      return this.backend === 'file' ? name in this.file.read() : this.generations.get(name) !== null;
    } catch {
      return false;
    }
  }

  /** The keychain account of the key saved under `name` now, from the record on disk, or null. */
  private savedAccount(name: SecretName) {
    const generation = this.generations.get(name);
    if (!generation) this.reads.forget(name);
    return generation && this.account(name, generation);
  }

  /** The keychain account of generation `generation` of key `name` in this data folder. */
  private account(name: SecretName, generation: string) {
    return `${this.homeId}:${name}:${generation}`;
  }

  /**
   * Whether keychain account `account` is one of key `name` in this data folder: a
   * generation of it, or the account without a generation that earlier builds used,
   * under which nothing is saved any more.
   */
  private ownAccount(name: SecretName, account: string) {
    return account === `${this.homeId}:${name}` || account.startsWith(`${this.homeId}:${name}:`);
  }

  /**
   * Ends the recorded generation of `name` if `account` is that generation's; a removal
   * with a generation to restore records that one in its place instead. The caller holds
   * the key file lock.
   */
  private endGeneration(name: SecretName, account: string, restore?: string) {
    const generation = this.generations.get(name);
    if (!generation || account !== this.account(name, generation)) return;
    if (restore) this.generations.set(name, restore);
    else this.generations.end(name, generation);
    this.reads.forget(name);
  }

  /**
   * Refuses, before anything is changed, a removal whose recorded keychain entry is
   * not this location's: the folder was moved or copied after the removal began.
   */
  private refuseOtherFolder(name: SecretName, removal: Removal) {
    if (!this.ownAccount(name, removal.account)) throw removalInOtherFolder(name, removal.account, removal.id);
  }

  /** Stops unless the folder at `dir` is still the one the store opened. */
  private sameFolder() { if (!stillThere(this.dir, this.incarnation)) throw dataFolderChanged(); }

  /**
   * Where the system keychain keeps the key stored under `name`: its service and account,
   * which name the entry and hold no part of the key. Null when the keychain holds none of it.
   */
  keychainEntry(name: SecretName) {
    this.check(name);
    const generation = this.generations.get(name);
    return generation ? { service: SERVICE, account: this.account(name, generation) } : null;
  }

  /** Whether a removal of `name` is waiting; an unreadable record counts as one. */
  private removalWaiting(name: SecretName) {
    return this.removals()?.has(name) ?? true;
  }

  /** Runs `run` holding the key file lock, for changes to the list of labeled keys. */
  withKeyLock<T>(run: () => Promise<T>) {
    return this.locked(run);
  }

  private check(name: string) {
    if (!this.names.has(name) && !this.slots.owner(name)) throw new LumenError('unknown_key', 404, 'Unknown key name');
  }

  private async withKeychain<T>(run: (keychain: Keychain) => Promise<T>): Promise<T> {
    try {
      return await run(this.keychain);
    } catch (error) {
      if (isKeychainOff(error)) throw error;
      // The underlying message is dropped: it may include the value being stored.
      throw keychainUnavailable();
    }
  }
}
