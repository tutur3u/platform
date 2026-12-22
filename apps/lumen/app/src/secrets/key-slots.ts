import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { writePrivateFile } from '../server/token';

/** The id of the key every provider had before keys were labeled. It is stored under the provider's name. */
export const DEFAULT_SLOT = 'default';

/** The shape of an added key's id. */
export const SLOT_ID = /^[0-9a-f]{8}$/;

export interface KeySlot {
  id: string;
  label: string;
}

export interface ProviderSlots {
  /** The key calls use, or null when the user has chosen none. */
  active: string | null;
  slots: KeySlot[];
}

export const slotsDamaged = () =>
  new LumenError(
    'key_slots_damaged',
    409,
    'The list of saved keys (key-slots.json) is damaged, so no AI key is used and none can be chosen or changed. ' +
      'Restore that file from a backup, or remove it to go back to each provider\'s Default key. Nothing was changed.'
  );

/** A change whose key was removed, or whose list changed, while it waited for the key file lock. */
export const slotChanged = () =>
  new LumenError('key_slot_changed', 409, 'That key was removed or changed meanwhile. Nothing was changed.');

/** Names the first key of every provider shows as; no added key may take them. */
const RESERVED_LABELS = ['default', 'mặc định'];

export const invalidLabel = () =>
  new LumenError('invalid_key_label', 400, 'A key name is 1 to 40 characters and differs from the provider\'s other key names.');

export const unknownSlot = () => new LumenError('unknown_key', 404, 'Unknown key name');

/** The storage name of key `id` of `provider`: the provider's own name for its first key. */
export const storageName = (provider: string, id: string) => (id === DEFAULT_SLOT ? provider : `${provider}.${id}`);

export const newSlotId = () => randomBytes(4).toString('hex');

export function cleanLabel(input: unknown) {
  const text = typeof input === 'string' ? input.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
  // No control characters, and never the name the first key shows as.
  if (text.length < 1 || text.length > 40 || /[\p{C}]/u.test(text)) throw invalidLabel();
  if (RESERVED_LABELS.includes(text.toLocaleLowerCase())) throw invalidLabel();
  return text;
}

/** What a provider has with nothing recorded: its first key, under the provider's name, in use. */
const initial = (): ProviderSlots => ({ active: DEFAULT_SLOT, slots: [{ id: DEFAULT_SLOT, label: '' }] });

/**
 * The labeled keys of each provider and the one in use, in `key-slots.json`. It holds
 * ids and labels only, never a key. A provider with no entry has its first key alone,
 * stored under its own name, so keys saved before labels existed keep working unchanged.
 * Every change is made by a caller that holds the key file lock.
 */
export class KeySlots {
  private readonly path: string;

  constructor(home: string, private readonly providers: ReadonlySet<string>) {
    this.path = join(home, 'key-slots.json');
  }

  /** Throws `key_slots_damaged` when the record cannot be read. */
  entries(): Map<string, ProviderSlots> {
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw slotsDamaged();
    }
    try {
      const parsed = JSON.parse(text) as { providers?: unknown };
      const providers = parsed.providers;
      if (Object.keys(parsed).length !== 1 || typeof providers !== 'object' || providers === null || Array.isArray(providers)) {
        throw slotsDamaged();
      }
      const result = new Map<string, ProviderSlots>();
      for (const [name, value] of Object.entries(providers as Record<string, unknown>)) {
        if (!this.providers.has(name)) continue;
        result.set(name, validProvider(value));
      }
      return result;
    } catch {
      throw slotsDamaged();
    }
  }

  /**
   * A provider's keys. Throws `key_slots_damaged` when the record cannot be read: no key
   * is then used for any provider, so a damaged record never sends a call with a key
   * other than the one chosen.
   */
  of(provider: string): ProviderSlots {
    return this.entries().get(provider) ?? initial();
  }

  /** The storage name of key `id` of `provider`, if `provider` has that key. */
  find(provider: string, id: string) {
    return this.of(provider).slots.find((slot) => slot.id === id) ?? null;
  }

  /** The provider and key id a storage name belongs to, if it names a recorded key. */
  owner(name: string): { provider: string; id: string } | null {
    if (this.providers.has(name)) return { provider: name, id: DEFAULT_SLOT };
    const dot = name.lastIndexOf('.');
    if (dot < 1) return null;
    const provider = name.slice(0, dot);
    const id = name.slice(dot + 1);
    if (!this.providers.has(provider) || !SLOT_ID.test(id)) return null;
    return this.find(provider, id) ? { provider, id } : null;
  }

  /**
   * Writes `change` of the provider's keys. The caller holds the key file lock, so the
   * list `change` reads is the one written over. A result whose key in use is not in its
   * list, or that repeats an id, is refused and nothing is written.
   */
  update(provider: string, change: (current: ProviderSlots) => ProviderSlots) {
    const entries = this.entries();
    const next = change(entries.get(provider) ?? initial());
    const ids = new Set(next.slots.map((slot) => slot.id));
    if (ids.size !== next.slots.length || (next.active !== null && !ids.has(next.active)) || !ids.has(DEFAULT_SLOT)) {
      throw slotChanged();
    }
    entries.set(provider, next);
    const providers = Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
    writePrivateFile(this.path, `${JSON.stringify({ providers })}\n`);
  }
}

function validProvider(value: unknown): ProviderSlots {
  if (typeof value !== 'object' || value === null) throw slotsDamaged();
  const { active, slots } = value as { active?: unknown; slots?: unknown };
  if (!Array.isArray(slots)) throw slotsDamaged();
  const seen = new Set<string>();
  const list = slots.map((slot) => {
    const { id, label } = (slot ?? {}) as { id?: unknown; label?: unknown };
    if (typeof id !== 'string' || (id !== DEFAULT_SLOT && !SLOT_ID.test(id)) || seen.has(id)) throw slotsDamaged();
    if (typeof label !== 'string' || label.length > 40) throw slotsDamaged();
    seen.add(id);
    return { id, label };
  });
  if (active !== null && (typeof active !== 'string' || !seen.has(active))) throw slotsDamaged();
  if (!seen.has(DEFAULT_SLOT)) throw slotsDamaged();
  return { active: active as string | null, slots: list };
}
