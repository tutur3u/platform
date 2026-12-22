import { LumenError } from '../errors';
import { type KeySlots, storageName } from './key-slots';
import type { SecretStore } from './store';

const UNUSABLE = ['keychain_unavailable', 'keychain_off', 'key_generations_damaged'];

/**
 * Which keys are set, per provider, and which one each provider uses. Never a value. A
 * provider's first key is read as before (at most one keychain read per provider); an
 * added key counts as set when its save is recorded, so listing many keys never raises a
 * keychain prompt per key. A call reads the key afresh. A damaged list of keys is
 * reported as such, with no key in use for any provider.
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
    return { set: !base.pending && store.recorded(name), ...base };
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
    providers.push({ name, label, active: list?.active ?? null, slots });
  }
  return {
    store: backend,
    keychain: store.keychainSetting,
    homeId: store.homeId,
    available,
    slots: lists ? ('ok' as const) : ('damaged' as const),
    keys,
    providers,
  };
}
