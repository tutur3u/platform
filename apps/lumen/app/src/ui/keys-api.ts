import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { BackgroundUse } from '../secrets/background-keys';
import type { KeyAccess } from '../secrets/key-reads';
import { api } from './api';
import { webChanged } from './web-state';

export interface KeySlotStatus {
  id: string;
  label: string;
  set: boolean;
  pending: boolean;
  removal: string | null;
}

export interface ProviderKeys {
  name: string;
  label: string;
  /** The key calls use, or null when none is chosen. */
  active: string | null;
  /** What this run of Lumen knows of the key in use; null without a keychain entry. */
  access?: KeyAccess | null;
  /** Whether background work may read the key in use by itself; null where Lumen keeps no such choice. */
  background?: BackgroundUse | null;
  slots: KeySlotStatus[];
}

export interface KeyStatus {
  store: 'keychain' | 'file';
  /** `off`: turned off with LUMEN_KEYCHAIN, so only the file can hold keys. */
  keychain: 'on' | 'off';
  available: boolean;
  /** Lumen runs on macOS, whose prompt has an Always Allow button. */
  mac?: boolean;
  /** The one-time notice about a change of signature is due. */
  notice?: boolean;
  /** `damaged`: the list of keys cannot be read, so no key is used for any provider. */
  slots: 'ok' | 'damaged';
  keys: { name: string; label: string; set: boolean; pending: boolean }[];
  providers: ProviderKeys[];
}

export type ViewResult =
  | { result: 'shown' }
  | { result: 'declined' }
  | { result: 'keychain'; service: string; account: string }
  | { result: 'terminal'; command: string };

export const keysQuery = queryOptions({ queryKey: ['keys'], queryFn: () => api<KeyStatus>('/api/keys') });

/** The keys a provider lists: every added key, and its first key while it is saved or being removed. */
export const listedSlots = (provider: ProviderKeys) =>
  provider.slots.filter((slot) => slot.id !== 'default' || slot.set || slot.pending);

/** Keep pending removals and named slots that need repair reachable. */
export function savedKeyRows(providers: ProviderKeys[]) {
  return providers.flatMap((provider) => listedSlots(provider).map((slot) => ({ provider, slot })))
    .sort((a, b) => a.slot.label.localeCompare(b.slot.label) || a.provider.label.localeCompare(b.provider.label));
}

/** The path of one saved key in the API. Ids are fixed-shape, never typed text. */
export const slotPath = (provider: string, id: string) =>
  `/api/keys/${encodeURIComponent(provider)}/slots/${encodeURIComponent(id)}`;

/**
 * After keys change: whatever was read with the key used before is read again, so
 * readiness, model lists and the default models follow the new key at once. What the web
 * costs depends on a key too, and is read again in every window.
 */
export const refreshAfterKeyChange = (client: QueryClient) =>
  Promise.all([
    webChanged(client),
    ...[['keys'], ['meta'], ['model-catalog'], ['local-provider']].map((queryKey) => client.invalidateQueries({ queryKey })),
  ]);

/** Lets the system ask for the key in use for `provider`. Resolves once Lumen may use it. `again`: only that. Whether background work may use it stays as it was. */
export const allowKey = (provider: string, again: boolean) => api(`/api/keys/${encodeURIComponent(provider)}/allow`, { method: 'POST', ...(again && { body: { again } }) });

/** Background work stops using the keys of `provider`. */
export const stopKey = (provider: string) => api(`/api/keys/${encodeURIComponent(provider)}/allow`, { method: 'DELETE' });

export async function chooseKey(client: QueryClient, provider: string, slot: string) {
  await api(`/api/keys/${encodeURIComponent(provider)}/active`, { method: 'PUT', body: { slot } });
  await refreshAfterKeyChange(client);
}
