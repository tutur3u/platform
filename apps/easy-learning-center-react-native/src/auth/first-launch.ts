import type { SupportedStorage } from '@supabase/auth-js';

/** Remembers something only as long as the app stays installed. */
export type InstallMarker = { isSet(): boolean; set(): void; clear(): void };

/**
 * Device storage that ignores what an earlier installation left behind. The
 * iOS keychain outlives the app, so a reinstall would otherwise open signed in
 * to the last parent's account.
 */
export function forgetEarlierInstall(
  device: SupportedStorage,
  marker: InstallMarker
): SupportedStorage {
  /** False when the old entry could not be removed; it is then never read. */
  let clean: Promise<boolean> | null = null;
  const settle = () => {
    marker.set();
    return true;
  };
  const clear = (key: string) => {
    clean ??= marker.isSet()
      ? Promise.resolve(true)
      : Promise.resolve(device.removeItem(key)).then(settle, () => false);
    return clean;
  };

  return {
    getItem: async (key) => ((await clear(key)) ? device.getItem(key) : null),
    setItem: async (key, value) => {
      await clear(key);
      await device.setItem(key, value);
      // Whatever was there is overwritten.
      clean = Promise.resolve(settle());
    },
    removeItem: async (key) => {
      try {
        await device.removeItem(key);
      } catch (error) {
        // The next launch then deletes the entry before it reads anything.
        marker.clear();
        throw error;
      }
    },
  };
}
