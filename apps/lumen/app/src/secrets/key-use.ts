import type { KeyAccess } from './key-reads';
import type { SecretStore } from './store';

/** What this run knows of the key in use for `provider`; null when no keychain entry of one is recorded. Reads no key. */
export function keyAccess(store: SecretStore, provider: string): KeyAccess | null {
  try {
    const name = store.inUse(provider);
    return name ? store.accessOf(name) : null;
  } catch {
    return null;
  }
}

/** Whether `provider` has no saved key any more. A replaced key still counts as one. Reads no key. */
export function keyRemoved(store: SecretStore, provider: string) {
  const name = store.inUse(provider);
  return !name || (store.backend === 'file' ? !store.recorded(name) : store.accessOf(name) === null);
}

/** Whether background work for `provider` would first have to ask the system: for the key, or to finish removing one. */
export function waitsForKey(store: SecretStore, provider: string) {
  if (store.keychainSetting === 'off') return false;
  try {
    const name = store.inUse(provider);
    if (!name) return false;
    const access = store.accessOf(name);
    return (store.removals()?.has(name) ?? true) || (access !== null && access !== 'read');
  } catch {
    return false;
  }
}
