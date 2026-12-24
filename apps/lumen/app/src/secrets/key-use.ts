import type { KeyAccess } from './key-reads';
import type { KeySource } from '../shared/keys';

/** What this run knows of the key in use for `provider`; null when no keychain entry of one is recorded. Reads no key. */
export function keyAccess(source: KeySource, provider: string): KeyAccess | null {
  try {
    const store = source.of(provider);
    const name = store.inUse(provider);
    return name ? store.accessOf(name) : null;
  } catch {
    return null;
  }
}

/** Whether `provider` has no saved key any more. A replaced key still counts as one. Reads no key. */
export function keyRemoved(source: KeySource, provider: string) {
  if (!source.allowed) return true;
  const store = source.of(provider);
  const name = store.inUse(provider);
  return !name || (store.backend === 'file' ? !store.recorded(name) : store.accessOf(name) === null);
}

/** Whether background work for `provider` would first have to ask the system: for the key, or to finish removing one. */
export function waitsForKey(source: KeySource, provider: string) {
  const store = source.of(provider);
  if (store.keychainSetting === 'off') return false;
  try {
    const name = store.inUse(provider);
    if (!name) return false;
    const access = store.accessOf(name);
    return (store.removals()?.has(name) ?? true) || (access !== null && store.background.waits(name));
  } catch {
    return false;
  }
}
