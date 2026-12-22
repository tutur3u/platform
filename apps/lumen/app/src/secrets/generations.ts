import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { writePrivateFile } from '../server/token';

/** The shape of a key's generation. */
export const GENERATION = /^[0-9a-f]{16}$/;

export const newGeneration = () => randomBytes(8).toString('hex');

const damaged = () =>
  new LumenError(
    'key_generations_damaged',
    409,
    'The record of keys saved in the system keychain (key-generations.json) is damaged, so no key in the keychain ' +
      'is used and none is changed. Keys in the key file are not affected.'
  );

/**
 * The generation of each key this data folder keeps in the system keychain. A key is
 * stored under the account `<folder id>:<key name>:<generation>`. Every save makes a
 * new, random generation and removes the one it replaces, and a generation ends when
 * a removal of it begins, so each account is written once: a removal names exactly
 * one save's key, and no key saved later, from this folder or a restored copy of it,
 * is ever stored under that account. The record holds names
 * and generations only, never a key. Every change is made by a caller that holds
 * the key file lock.
 */
export class KeyGenerations {
  private readonly path: string;

  constructor(home: string) {
    this.path = join(home, 'key-generations.json');
  }

  /** Throws `key_generations_damaged` when the record cannot be read. */
  entries(): Map<string, string> {
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw damaged();
    }
    try {
      const parsed = JSON.parse(text) as { generations?: unknown };
      const generations = parsed.generations as Record<string, unknown> | undefined;
      // Exactly `{"generations": {"<name>": "<16 hex>", ...}}`; anything else is refused.
      if (
        Object.keys(parsed).length === 1 &&
        typeof generations === 'object' &&
        generations !== null &&
        !Array.isArray(generations) &&
        Object.values(generations).every((value) => typeof value === 'string' && GENERATION.test(value))
      ) {
        return new Map(Object.entries(generations as Record<string, string>));
      }
    } catch {
      // Falls through to the refusal below.
    }
    throw damaged();
  }

  get(name: string) {
    return this.entries().get(name) ?? null;
  }

  /** Records `generation` as the one of `name`. The caller holds the key file lock. */
  set(name: string, generation: string) {
    const entries = this.entries();
    entries.set(name, generation);
    this.write(entries);
  }

  /** Ends generation `generation` of `name`, if it is still the recorded one. The caller holds the key file lock. */
  end(name: string, generation: string) {
    const entries = this.entries();
    if (entries.get(name) !== generation) return;
    entries.delete(name);
    this.write(entries);
  }

  private write(entries: Map<string, string>) {
    const generations = Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
    writePrivateFile(this.path, `${JSON.stringify({ generations })}\n`);
  }
}
