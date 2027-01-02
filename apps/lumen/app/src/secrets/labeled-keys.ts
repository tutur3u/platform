import { LumenError } from '../errors';
import { cleanLabel, DEFAULT_SLOT, invalidLabel, newSlotId, type ProviderSlots, slotChanged, storageName, unknownSlot } from './key-slots';
import { refuseSame, rememberSaved } from './same-key';
import { cleanValue, type SecretStore } from './store';

const keyNotSet = () => new LumenError('key_not_set', 409, 'That key is not saved, so it cannot be used.');

function provider(store: SecretStore, name: string) {
  if (!store.definitions.some((item) => item.name === name)) throw unknownSlot();
  return name;
}

/** Key `id` of the list `current`, or `key_slot_changed` when the list no longer has it. */
function member(current: ProviderSlots, id: string) {
  const found = current.slots.find((slot) => slot.id === id);
  if (!found) throw slotChanged();
  return found;
}

/** Refuses a label another key of the provider already has, letter case aside. */
function uniqueLabel(current: ProviderSlots, label: string, except?: string) {
  if (current.slots.some((item) => item.id !== except && item.label.normalize('NFC').toLocaleLowerCase() === label.toLocaleLowerCase())) {
    throw invalidLabel();
  }
}

/**
 * Labeled keys: any number per provider, each stored like any other key, so the keychain,
 * the key file, removals and folder checks apply to each one alone. A key is only ever
 * sent to the provider it was saved under. Every check of the list and every change to it
 * happen in one hold of the key file lock, so a key removed meanwhile is never chosen.
 */
export const labeledKeys = {
  /**
   * Saves a new key for `name`. When the provider has no saved key in use, the new one is
   * put in use in the same hold of the lock that saves it. A key that is saved already is
   * refused before anything is written.
   */
  async add(store: SecretStore, name: string, labelInput: unknown, valueInput: unknown) {
    provider(store, name);
    const label = cleanLabel(labelInput);
    const value = cleanValue(valueInput);
    // Outside the lock: a keychain read never runs inside it.
    await refuseSame(store, name, value);
    let id = newSlotId();
    await store.withKeyLock(async () =>
      store.slots.update(name, (current) => {
        uniqueLabel(current, label);
        while (current.slots.some((item) => item.id === id)) id = newSlotId();
        return { ...current, slots: [...current.slots, { id, label }] };
      })
    );
    const stored = storageName(name, id);
    let saved = false;
    try {
      await store.setStored(
        stored,
        value,
        () => member(store.slots.of(name), id),
        () => {
          saved = true;
          store.slots.update(name, (current) => {
            const inUse = current.active !== null && store.storedHeld(storageName(name, current.active));
            return inUse ? current : { ...current, active: id };
          });
        }
      );
    } catch (error) {
      // Keep a saved key reachable for selection or removal if activation fails.
      if (saved) throw error;
      await store
        .withKeyLock(async () =>
          store.slots.update(name, (current) => ({
            active: current.active === id ? null : current.active,
            slots: current.slots.filter((item) => item.id !== id),
          }))
        )
        .catch(() => {});
      throw error;
    }
    rememberSaved(store, stored, value);
    return { id };
  },

  async rename(store: SecretStore, name: string, id: string, labelInput: unknown) {
    provider(store, name);
    if (id === DEFAULT_SLOT) throw unknownSlot();
    const label = cleanLabel(labelInput);
    await store.withKeyLock(async () =>
      store.slots.update(name, (current) => {
        member(current, id);
        uniqueLabel(current, label, id);
        return { ...current, slots: current.slots.map((item) => (item.id === id ? { ...item, label } : item)) };
      })
    );
  },

  /** Replaces the value of one saved key, keeping its label and whether it is in use. */
  async replace(store: SecretStore, name: string, id: string, valueInput: unknown) {
    provider(store, name);
    if (!store.slots.find(name, id)) throw unknownSlot();
    const value = cleanValue(valueInput);
    await refuseSame(store, name, value, id);
    const stored = storageName(name, id);
    await store.setStored(stored, value, () => member(store.slots.of(name), id));
    rememberSaved(store, stored, value);
  },

  /**
   * Puts a saved key in use for `name`. Calls read it from then on. The key must still be
   * listed, saved and not being removed when the lock is held.
   */
  async use(store: SecretStore, name: string, id: string) {
    provider(store, name);
    if (!store.slots.find(name, id)) throw unknownSlot();
    await store.withKeyLock(async () =>
      store.slots.update(name, (current) => {
        member(current, id);
        if (!store.storedHeld(storageName(name, id))) throw keyNotSet();
        return { ...current, active: id };
      })
    );
  },

  /**
   * Removes one saved key. If it was in use, no key is in use until the user picks one:
   * another key is never put in its place. The list changes in the same hold of the lock
   * as the removal, and only when the removal is confirmed or waiting; a removal that
   * fails before it begins changes nothing.
   */
  async remove(store: SecretStore, name: string, id: string) {
    provider(store, name);
    if (!store.slots.find(name, id)) throw unknownSlot();
    return store.deleteStored(storageName(name, id), (confirmed) => store.forgetHeld(name, id, confirmed));
  },
};
