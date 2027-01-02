import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { withinBound } from '../generate/limits';
import { LumenError } from '../errors';
import { storageName } from './key-slots';
import { QuietKeychain } from './quiet-keychain';
import type { SecretStore } from './store';

/** The same key is there already, so nothing was saved. It does not say which one. */
export const keyAlreadySaved = () =>
  new LumenError('key_already_saved', 409, 'This key is already saved for this provider. Nothing was added.');

/** How long the keychain may take to say what a saved key is. */
const LOOK_MS = 3_000;

/** Made anew in each run and never written down, so a digest says nothing outside of it. */
const salt = randomBytes(32);
const digest = (value: string) => createHmac('sha256', salt).update(value).digest();
/** The keys that this run has saved, by keychain entry. Digests only. */
const made = new WeakMap<SecretStore, Map<string, Buffer>>();

/** Remembers the key just saved under `name`, so the same one is known again without asking the keychain. */
export function rememberSaved(store: SecretStore, name: string, value: string) {
  const entry = store.backend === 'keychain' ? store.keychainEntry(name) : null;
  if (!entry) return;
  const known = made.get(store) ?? new Map<string, Buffer>();
  known.set(entry.account, digest(value));
  made.set(store, known);
}

/** The digest of the key saved under `name`, or null when it cannot be read without a window of the system. */
async function savedDigest(store: SecretStore, name: string): Promise<Buffer | null> {
  if (store.backend === 'file') {
    const value = await store.getStored(name);
    return value ? digest(value) : null;
  }
  const entry = store.keychainEntry(name);
  if (!entry) return null;
  // Deleted outside of Lumen, so there is no key to be the same as.
  if (store.reads.access(name, entry.account) === 'gone') return null;
  const known = made.get(store)?.get(entry.account);
  if (known) return known;
  const read = store.reads.value(name, entry.account);
  if (read) return digest(read);
  if (!(store.keychain instanceof QuietKeychain)) return null;
  const answer = await withinBound(store.keychain.quiet({ service: entry.service, name: entry.account }), LOOK_MS);
  return 'value' in answer ? digest(answer.value) : null;
}

/**
 * Refuses `value` when `provider` has it already, under any name but `except`. A key that cannot be compared without
 * asking the person is passed over: then the worst is a second entry, and never a window or a key that is not saved.
 */
export async function refuseSame(store: SecretStore, provider: string, value: string, except?: string) {
  const wanted = digest(value);
  for (const { id } of store.slots.of(provider).slots) {
    const name = storageName(provider, id);
    if (id === except || !store.storedHeld(name)) continue;
    const saved = await savedDigest(store, name).catch(() => null);
    if (saved && timingSafeEqual(saved, wanted)) throw keyAlreadySaved();
  }
}
