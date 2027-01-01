import type { SupportedStorage } from '@supabase/auth-js';
import * as SecureStore from 'expo-secure-store';
import type { PhoneEntry } from './kept-adds';

const KEY = 'tuturuuu-rn-calendar-add';
export const HABIT_ENTRIES_KEY = 'tuturuuu-rn-habit-entries';

/**
 * On an iPhone it can be read only while the phone is unlocked, and it never
 * leaves this phone. Android encrypts it with a key of the phone's keystore,
 * and plugins/with-no-backup.js keeps it out of backups.
 */
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** Fails instead of answering when the phone cannot read or write. */
export const keptAddsStorage: SupportedStorage = {
  getItem: (key) => SecureStore.getItemAsync(key, options),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
  removeItem: async (key) => {
    await SecureStore.deleteItemAsync(key, options);
    // iOS reports success even when the keychain kept the entry.
    if ((await SecureStore.getItemAsync(key, options)) !== null) {
      throw new Error('The phone kept the entry');
    }
  },
};

/** The one entry of `storage` under `key` that holds what is not confirmed. */
export const keptAddsEntry = (
  storage: SupportedStorage,
  key = KEY
): PhoneEntry => ({
  get: async () => (await storage.getItem(key)) ?? null,
  set: async (value) => {
    await storage.setItem(key, value);
  },
  remove: async () => {
    await storage.removeItem(key);
  },
});
