import type { SupportedStorage } from '@supabase/auth-js';
import * as SecureStore from 'expo-secure-store';

/**
 * Keychain class matching apps/mobile: readable after first unlock, never
 * backed up or restored to another device.
 */
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** Keeps the session in the iOS keychain or Android keystore. */
export const secureSessionStorage: SupportedStorage = {
  // An unreadable entry opens signed out; the next sign-in overwrites it.
  getItem: (key) => SecureStore.getItemAsync(key, options).catch(() => null),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
  removeItem: async (key) => {
    await SecureStore.deleteItemAsync(key, options);
    // iOS reports success even when the keychain kept the entry.
    if ((await SecureStore.getItemAsync(key, options)) !== null) {
      throw new Error('The device kept the session');
    }
  },
};
