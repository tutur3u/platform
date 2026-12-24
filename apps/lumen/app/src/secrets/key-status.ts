import { LumenError } from '../errors';
import { type KeySlots, storageName } from './key-slots';
import type { KeyAccess } from './key-reads';
import type { SecretStore } from './store';

/** No entry was found for it, or its save failed. */
const MISSING: (KeyAccess | null)[] = ['gone', 'unsaved'];
const UNUSABLE = ['keychain_unavailable', 'keychain_off', 'key_generations_damaged'];

/**
 * Which keys are set, per provider, and which one each provider uses. Never a value, and
 * never a keychain read: a key counts as set when its save is recorded, unless a read of
 * this run did not find it. `access` says whether the key in use was read, is being read or
 * asked for, or was refused, and `background` whether background work may read it by itself. A
 * damaged list of keys is reported as such, with no key in use for any provider.
 */
export async function keyStatus(store: SecretStore) {
  const backend = store.backend;
  let available = true;
  const pending = store.removals();
  const removalOf = (name: string) => {
    const removal = pending?.get(name);
    // An unreadable record of removals counts every key as pending.
    return { pending: pending === null || Boolean(removal), removal: removal?.id ?? null, otherFolder: store.otherFolder(name, removal) };
  };
  /** Null as well for a record that cannot be read, which is reported on its own. */
  const accessOf = (name: string) => {
    try {
      return store.accessOf(name);
    } catch {
      return null;
    }
  };
  /** Null as well where Lumen keeps no such choice, so the page offers none. */
  const backgroundOf = (name: string) => {
    try {
      return store.background.state(name);
    } catch {
      return null;
    }
  };
  const first = async (name: string) => {
    const base = removalOf(name);
    let set = false;
    try {
      set = !base.pending && available && (await store.hasStored(name));
    } catch (error) {
      if (!(error instanceof LumenError) || !UNUSABLE.includes(error.code)) throw error;
      available = false;
    }
    return { set, ...base };
  };
  const added = (name: string) => {
    const base = removalOf(name);
    return { set: !base.pending && store.recorded(name) && !MISSING.includes(accessOf(name)), ...base };
  };
  let lists: Map<string, ReturnType<KeySlots['of']>> | null;
  try {
    lists = new Map(store.definitions.map(({ name }) => [name, store.slots.of(name)]));
  } catch {
    lists = null;
  }
  const keys = [];
  const providers = [];
  for (const { name, label } of store.definitions) {
    const own = await first(name);
    keys.push({ name, label, ...own });
    const list = lists?.get(name);
    const slots = (list?.slots ?? []).map((slot) => {
      const stored = storageName(name, slot.id);
      return { ...(stored === name ? own : added(stored)), id: slot.id, label: slot.label, name: stored };
    });
    const active = list?.active ?? null;
    const access = active === null ? null : accessOf(storageName(name, active));
    // The last read or save this run tried did not work, so the page offers what else can be done.
    if (access === 'unavailable' || access === 'unsaved') available = false;
    providers.push({ name, label, active, access, background: active === null ? null : backgroundOf(storageName(name, active)), slots });
  }
  return {
    store: backend,
    keychain: store.keychainSetting,
    homeId: store.homeId,
    available,
    /** The system that asks: only macOS has an Always Allow button. */
    mac: process.platform === 'darwin',
    slots: lists ? ('ok' as const) : ('damaged' as const),
    keys,
    providers,
  };
}
