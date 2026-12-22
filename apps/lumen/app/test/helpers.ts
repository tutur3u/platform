import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KeyGenerations } from '../src/secrets/generations';
import { homeId, type Keychain } from '../src/secrets/store';

export function temporaryHome() {
  const home = mkdtempSync(join(tmpdir(), 'lumen-test-'));
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

/** Stands in for the system keychain, which tests must never touch. */
export function memoryKeychain(): Keychain & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get: async ({ name }) => entries.get(name) ?? null,
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => entries.delete(name),
  };
}

/** A key-shaped value assembled at run time, so none is written in the repository. */
export function canaryKey(prefix: string[] = ['s', 'k-']) {
  const random = crypto.randomUUID().replaceAll('-', '');
  return `${prefix.join('')}canary-${random}`;
}

/**
 * The keychain account Lumen uses for key `name` of data folder `home`: the one of
 * its recorded generation. A key with none has no account; this one is never used.
 */
export const keychainAccount = (home: string, name: string) =>
  `${homeId(home)}:${name}:${new KeyGenerations(realpathSync.native(home)).get(name) ?? 'no-generation'}`;
