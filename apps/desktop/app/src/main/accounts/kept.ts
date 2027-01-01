import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { ProfileStore } from '../profile/profile.ts';
import type { Keychain } from '../this-mac/keys.ts';
import { Names } from './names.ts';

/** One-way, so that the file names nobody without being opened. */
const markOf = (person: string): string =>
  createHash('sha256').update(person).digest('hex');

/** The name and the picture of the one account that is signed in here. */
export function openKept(folder: string, keychain: Keychain): ProfileStore {
  const listeners = new Set<() => void>();
  const names = new Names(join(folder, 'account-names'), keychain, () => {
    for (const listener of [...listeners]) listener();
  });
  return {
    known: (person) => names.of(markOf(person)),
    isMissing: (person) => names.isMissing(markOf(person)),
    wasAsked: (person) => names.wasAsked(markOf(person)),
    knows: (person, { name, email, picture }) =>
      void names.keep(markOf(person), { name, email, picture }),
    belongsTo: (person) => names.keepOnly(person && markOf(person)),
    onChange(run) {
      listeners.add(run);
      return () => void listeners.delete(run);
    },
  };
}
