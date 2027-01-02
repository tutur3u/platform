import { LumenError } from '../errors';
import { refuseOffline } from '../net/offline';
import type { KeyUse } from '../secrets/key-reads';
import { slotChanged, storageName, unknownSlot } from '../secrets/key-slots';
import { labeledKeys } from '../secrets/labeled-keys';
import type { SecretStore } from '../secrets/store';
import { cleanValue, ownKeyUnreadable } from '../secrets/store-errors';
import type { Store } from '../db/store';

const SCOPE = 'ai.scope.keys';
/** `lost` names the providers whose own key was in a key file that could not be read when a new one was begun. */
interface Scope { own: string[]; back: string[]; lost: string[] }

/**
 * The keys a project uses. They are saved once, by the first project, and read there. A key that was
 * saved in the project itself stays that project's, until the person goes back to the default.
 */
export class ProjectKeys {
  constructor(private readonly settings: Pick<Store, 'getSetting' | 'setSetting' | 'staysHere' | 'defaultsSettled'>, readonly own: SecretStore, readonly shared: SecretStore = own, private readonly pausedNow: boolean | (() => boolean) = false) {
    // While nobody can tell which keys are saved here, nothing is written down about them.
    if (own === shared || own.unreadable()) return;
    // Kept as this project's, so removing such a key later ends its use here instead of going on with another one.
    const scope = this.scope();
    const mine = this.definitions.map(({ name }) => name).filter((name) => !scope.own.includes(name) && !scope.back.includes(name) && this.saved(name));
    if (mine.length) settings.setSetting(SCOPE, JSON.stringify({ ...scope, own: [...scope.own, ...mine] }));
  }

  /** False in a project that stays on this computer: then no key is read for it, so nothing can be sent. */
  get allowed() { return !this.settings.staysHere; }
  get definitions() { return this.shared.definitions; }

  private scope(): Scope {
    try {
      const saved = JSON.parse(this.settings.getSetting(SCOPE) ?? '{}') as Partial<Scope>;
      return { own: saved.own ?? [], back: saved.back ?? [], lost: saved.lost ?? [] };
    } catch {
      return { own: [], back: [], lost: [] };
    }
  }

  private saved(provider: string) {
    // What cannot be read may hold a key, so it counts as one. Otherwise the key for all would take its place in silence.
    if (this.own.unreadable()) return true;
    try {
      return this.own.slots.of(provider).slots.some(({ id }) => this.own.recorded(storageName(provider, id)) || this.own.removals()?.has(storageName(provider, id)) !== false);
    } catch {
      // A list of keys that cannot be read must not send anything with another key.
      return true;
    }
  }

  isOwn(name: string) {
    const provider = name.split('.')[0]!;
    if (this.own === this.shared) return true;
    const { own, back } = this.scope();
    return own.includes(provider) || (!back.includes(provider) && this.saved(provider)) || !this.settings.defaultsSettled;
  }

  /** With `own`, the project uses only its own key for this provider. Back at the default, a key of its own stays saved but unused. */
  setOwn(provider: string, own: boolean) {
    const { own: mine, back, lost } = this.scope();
    const others = (list: string[]) => list.filter((name) => name !== provider);
    this.settings.setSetting(SCOPE, JSON.stringify({ own: [...others(mine), ...(own ? [provider] : [])], back: [...others(back), ...(own ? [] : [provider])], lost: others(lost) } satisfies Scope));
  }

  /** Why the project's own key of a provider cannot be read, or null. A key that was lost can be entered again, unless only the record of them is damaged. */
  lost(provider: string): 'file' | 'record' | null {
    if (this.own === this.shared || !this.isOwn(provider)) return null;
    return this.own.unreadable() ?? (this.scope().lost.includes(provider) && !this.saved(provider) ? 'file' : null);
  }

  /**
   * The person enters a key again that could not be read. It is saved as the one in use, in a new key file when the old
   * one is damaged. The other providers stay the project's own until the person decides about each of them too.
   */
  async enterAgain(provider: string, input: unknown) {
    const value = cleanValue(input);
    // Readable again by now, or the key for all was chosen: then this is no longer what the person was asked.
    if (this.lost(provider) !== 'file') throw slotChanged();
    if (this.own.unreadable()) {
      const { own, back } = this.scope();
      const lost = this.definitions.map(({ name }) => name).filter((name) => !back.includes(name));
      // Written down first, so a stop between the two leaves nothing that would use the key for all.
      this.settings.setSetting(SCOPE, JSON.stringify({ own: [...new Set([...own, ...lost])], back, lost } satisfies Scope));
      await this.own.startOver();
    }
    await this.own.set(provider, value);
  }

  /** Whether a key of the project's own is still saved here while the default is used. */
  hasOlder(provider: string) { return this.own !== this.shared && !this.isOwn(provider) && !this.own.unreadable() && this.saved(provider); }

  /** Removes the project's own keys of a provider that it does not use any more. */
  async removeOlder(provider: string) {
    if (!this.hasOlder(provider)) throw new LumenError('key_not_set', 409);
    let keychainChecked = true;
    for (const { id } of this.own.slots.of(provider).slots) {
      const name = storageName(provider, id);
      if (this.own.recorded(name) || this.own.removals()?.has(name) !== false) keychainChecked = (await labeledKeys.remove(this.own, provider, id)).keychainChecked && keychainChecked;
    }
    return { keychainChecked };
  }

  /** The keys that `name`, a provider or one of its keys, belongs to. */
  of(name: string): SecretStore { return this.isOwn(name) ? this.own : this.shared; }

  private get paused() { return typeof this.pausedNow === 'function' ? this.pausedNow() : this.pausedNow; }

  async get(provider: string, use?: KeyUse) {
    if (this.paused && use === 'background') throw new LumenError('background_paused', 409);
    refuseOffline();
    if (!this.allowed) throw new LumenError('project_stays_here', 409);
    if (this.lost(provider)) throw ownKeyUnreadable();
    const store = this.of(provider);
    const value = await store.get(provider, use);
    // Another choice may have been made while the system asked for the key.
    if (!this.allowed) throw new LumenError('project_stays_here', 409);
    return this.of(provider) === store ? value : store === this.own ? this.shared.get(provider, use) : this.own.get(provider, use);
  }

  /**
   * One saved key of a provider, in use or not, for a request about that key which the person makes now. `still`
   * throws when it may not be sent any more: the project stays here, or the key was removed or replaced meanwhile.
   */
  async one(provider: string, id: string): Promise<{ value: string; still: () => void }> {
    const allowed = () => {
      refuseOffline();
      if (!this.allowed) throw new LumenError('project_stays_here', 409);
      if (this.lost(provider)) throw ownKeyUnreadable();
    };
    allowed();
    const store = this.of(provider);
    const name = storageName(provider, id);
    if (!store.slots.find(provider, id)) throw unknownSlot();
    const entry = store.keychainEntry(name)?.account;
    const value = await store.getStored(name);
    if (!value) throw new LumenError('key_not_set', 409);
    return {
      value,
      still: () => {
        allowed();
        if (this.of(provider) !== store || !store.storedHeld(name) || store.keychainEntry(name)?.account !== entry) throw slotChanged();
      },
    };
  }

  /** `use` goes on to the store: background work is refused there once the person stopped allowing the key. */
  isCurrent(provider: string, value: string, use?: KeyUse) { return !(this.paused && use === 'background') && this.allowed && !this.lost(provider) && this.of(provider).isCurrent(provider, value, use); }
  async has(provider: string) { return this.allowed && !this.lost(provider) && this.of(provider).has(provider); }

  async status() {
    const status = await this.shared.status();
    const names = this.own === this.shared ? [] : this.definitions.map(({ name }) => name).filter((name) => this.isOwn(name));
    if (!names.length) return status;
    const mine = this.own.unreadable() ? unknown(status) : await this.own.status();
    const pick = <Row extends { name: string }>(rows: Row[], others: Row[]) => rows.map((row) => names.includes(row.name) ? others.find(({ name }) => name === row.name) ?? row : row);
    return { ...status, available: status.available && mine.available, slots: mine.slots === 'damaged' ? mine.slots : status.slots,
      keys: pick(status.keys, mine.keys), providers: pick(status.providers, mine.providers) };
  }
}

type Status = Awaited<ReturnType<SecretStore['status']>>;
/** No key is named where nobody can tell which ones there are. */
const unknown = (status: Status): Status => ({ ...status, slots: 'ok',
  keys: status.keys.map(({ name, label }) => ({ name, label, set: false, pending: false, removal: null, otherFolder: null })),
  providers: status.providers.map(({ name, label }) => ({ name, label, active: null, access: null, background: null, slots: [] })) });

/** What asks for keys: a project's, or one store of them. */
export type KeySource = Pick<SecretStore, 'get' | 'isCurrent' | 'has' | 'of' | 'allowed' | 'definitions'>;
