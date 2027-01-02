import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { SavedKey } from '../../shared/ai-models.ts';
import { exactly, list, orNull, words } from '../pages/check.ts';
import { mark } from './approval.ts';
import { type Encryption, modelsOf, type SlotState, valSlot } from './slot.ts';

/** The key at the path itself. It was the only one before there were several. */
export const FIRST = 'default';
const MORE = /^[0-9a-f]{8}$/;
const keyId = words(8, /^(?:default|[0-9a-f]{8})$/);
/** A new key that a crash kept from taking its place. No list shows it. */
const LEFT = /^(?:[0-9a-f]{8}\.)?next$/;
/** A name that shows as it is: nothing hidden, and no other line. */
const keyName = words(40, /^(?=.*\S)\P{C}+$/u);
const form = exactly({
  owner: words(64, /^[a-f0-9]{64}$/),
  active: orNull(keyId),
  /** In the order they were added. An empty name is none. */
  keys: list(exactly({ id: keyId, label: words(40) }), 1_000),
});
type Note = { id: string; label: string };
type Notes = { active: string | null; keys: Note[] };

export const isKeyName = (value: unknown): value is string => {
  try {
    return keyName(value).length > 0;
  } catch {
    return false;
  }
};

/** `same`: this very key is there already. `unknown`: only the next look can tell. */
export type KeySaved = 'saved' | 'same' | 'unknown' | 'no';

/**
 * The Val keys of one person. Each has a private file of its own, which is
 * sealed and belongs to that person. The files say which keys there are. The
 * list beside them has only names and the choice, so a list that is missing or
 * damaged hides no key. Only the person changes which key is used.
 */
export function valKeyring(path: string, crypto: Encryption) {
  const folder = dirname(path);
  const base = basename(path);
  const listPath = `${path}.list`;
  /** One for each key, because each counts its own changes. */
  const slots = new Map<string, ReturnType<typeof valSlot>>();
  let revision = 0;

  const pathOf = (id: string) => (id === FIRST ? path : `${path}.${id}`);
  const slot = (id: string) => {
    const known = slots.get(id) ?? valSlot(pathOf(id), crypto);
    slots.set(id, known);
    return known;
  };
  const canSeal = () => {
    try {
      return crypto.isEncryptionAvailable() === true;
    } catch {
      return false;
    }
  };
  const filesHere = () => {
    try {
      return readdirSync(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  };
  /** What follows the name of the first key in the names of the others. */
  const endings = () =>
    filesHere()
      .filter((file) => file.startsWith(`${base}.`))
      .map((file) => file.slice(base.length + 1));
  /** Saving leaves none behind unless it was cut off, so none is in use. */
  const clearLeft = () => {
    for (const ending of endings())
      if (LEFT.test(ending)) rmSync(`${path}.${ending}`, { force: true });
  };
  /** The first one comes first, and the others in the order they were added. */
  const ids = (keys: readonly Note[] = []): string[] => {
    const more = endings()
      .filter((id) => MORE.test(id))
      .sort();
    const noted = keys.map(({ id }) => id).filter((id) => more.includes(id));
    return [
      ...(slot(FIRST).exists() ? [FIRST] : []),
      ...noted,
      ...more.filter((id) => !noted.includes(id)),
    ];
  };
  /**
   * Before there were several keys there was no list, and the first key was the
   * one in use. So it still is when it is alone and no list exists. In any other
   * case without a readable list nobody can tell, so none of them is.
   */
  const notes = (person: string): Notes => {
    let hasList = true;
    try {
      const info = lstatSync(listPath);
      if (!info.isFile() || info.size > 100_000) throw new Error('No list');
      const { owner, active, keys } = form(
        JSON.parse(readFileSync(listPath, 'utf8'))
      ) as Notes & { owner: string };
      if (owner === mark(person)) return { active, keys };
    } catch (error) {
      // Missing, damaged, or not readable. The keys themselves are still there.
      hasList = (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
    const isOnlyFirst = !hasList && ids().every((id) => id === FIRST);
    return { active: isOnlyFirst ? FIRST : null, keys: [] };
  };
  const write = (person: string, { active, keys }: Notes) => {
    const there = ids(keys);
    const labels = new Map(keys.map(({ id, label }) => [id, label]));
    const next = `${listPath}.new`;
    rmSync(next, { force: true });
    writeFileSync(
      next,
      JSON.stringify({
        owner: mark(person),
        active: active !== null && there.includes(active) ? active : null,
        keys: there.map((id) => ({ id, label: labels.get(id) ?? '' })),
      }),
      { mode: 0o600, flag: 'wx', flush: true }
    );
    renameSync(next, listPath);
  };
  /** The key in use, or null while there is none or none is chosen. */
  const activeOf = (person: string): string | null => {
    try {
      const { active } = notes(person);
      return active !== null && slot(active).exists() ? active : null;
    } catch {
      return null;
    }
  };
  /** Any key, also one that can't be read. Unclear counts as a yes. */
  const exists = () => {
    try {
      return ids().length > 0;
    } catch {
      return true;
    }
  };
  /** Everything of every key, the keys first. A yes means that nothing is left. */
  const removeAll = () => {
    revision += 1;
    try {
      const there = new Set([...ids(), ...slots.keys()]);
      const gone = [...there].map((id) => slot(id).remove());
      clearLeft();
      for (const file of [listPath, `${listPath}.new`])
        rmSync(file, { force: true });
      return gone.every(Boolean) && ids().length === 0;
    } catch {
      return false;
    }
  };
  /** Whether one of the keys is this very one. Shows no part of it. */
  const isThere = async (person: string, key: Buffer) => {
    for (const id of ids()) {
      const other = await slot(id).open(person);
      if (!other) continue;
      const isSame = other.length === key.length && timingSafeEqual(other, key);
      other.fill(0);
      if (isSame) return true;
    }
    return false;
  };

  return {
    exists,
    removeAll,
    activeOf,
    has: (id: string) => slot(id).exists(),
    generation: () => revision,
    state(person: string, id = activeOf(person)): SlotState {
      if (id !== null) return slot(id).state(person);
      // None is chosen, so there is nothing to read that could be damaged.
      if (!canSeal()) return 'unavailable';
      return exists() ? 'present' : 'absent';
    },
    open: async (person: string, id = activeOf(person)) =>
      id === null ? null : slot(id).open(person),
    /** Belongs to exactly this saved key, and says nothing of it. */
    seal: (id: string | null) => (id === null ? null : slot(id).seal()),
    modelsPath: (id: string) => modelsOf(pathOf(id)),
    /** Their names and states. No part of a key is in it. */
    list(person: string): { active: string | null; keys: SavedKey[] } {
      const { keys } = notes(person);
      return {
        active: activeOf(person),
        keys: ids(keys).map((id) => ({
          id,
          label: keys.find((one) => one.id === id)?.label ?? '',
          state: slot(id).state(person) === 'damaged' ? 'damaged' : 'saved',
        })),
      };
    },
    /** Another account has nothing of the one before it, whatever is left. */
    settle(person: string | null) {
      if (!person) return true;
      try {
        clearLeft();
        const there = ids();
        const before = there.length;
        const isDone = there
          .map((id) => slot(id).settle(person))
          .every(Boolean);
        const left = ids().length;
        if (left < before) revision += 1;
        if (!left)
          for (const file of [listPath, `${listPath}.new`])
            rmSync(file, { force: true });
        return isDone;
      } catch {
        return false;
      }
    },
    /**
     * Saves one more key, or with `replace` a new one in the place of that key.
     * The key comes first and its name after it. If this ends in between, every
     * key is still there and the one in use stays in use.
     */
    async save(
      person: string,
      key: Buffer,
      current: () => boolean,
      { label = '', replace }: { label?: string; replace?: string } = {}
    ): Promise<KeySaved> {
      try {
        if (await isThere(person, key)) return 'same';
        const old = notes(person);
        const active = activeOf(person);
        const there = ids(old.keys);
        // The choice is written down before there can be a second key. So a
        // crash after that leaves no doubt about which one is used.
        if (!current()) return 'no';
        if (!replace && there.length) write(person, { ...old, active });
        let id = replace ?? FIRST;
        while (!replace && there.includes(id))
          id = randomBytes(4).toString('hex');
        const before = slot(id).seal();
        if (!(await slot(id).save(person, key, current, replace !== undefined)))
          // Written, but not confirmed. Only the next look can tell.
          return slot(id).exists() && (!replace || slot(id).seal() !== before)
            ? 'unknown'
            : 'no';
        const isUsed = replace ? active === id : there.length === 0;
        if (isUsed) revision += 1;
        if (!replace)
          try {
            const keys = old.keys.filter((one) => one.id !== id);
            keys.push({ id, label });
            write(person, { active: isUsed ? id : active, keys });
          } catch {
            // The key is saved and is shown without its name.
            console.warn('[Val] The name of a key could not be kept');
          }
        return 'saved';
      } catch {
        return 'no';
      } finally {
        key.fill(0);
      }
    },
    /** The person chooses this key. Nothing else ever does. */
    use(person: string, id: string): boolean {
      if (slot(id).state(person) !== 'present') return false;
      try {
        write(person, { ...notes(person), active: id });
        revision += 1;
        return activeOf(person) === id;
      } catch {
        return false;
      }
    },
    rename(person: string, id: string, label: string): boolean {
      try {
        if (!isKeyName(label) || !slot(id).exists()) return false;
        const { keys } = notes(person);
        write(person, {
          active: activeOf(person),
          keys: ids(keys).map((one) => ({
            id: one,
            label:
              one === id
                ? label
                : (keys.find((known) => known.id === one)?.label ?? ''),
          })),
        });
        return true;
      } catch {
        return false;
      }
    },
    /** Another key is never put in its place. */
    remove(person: string, id: string): boolean {
      try {
        const { keys } = notes(person);
        const active = activeOf(person);
        const isUsed = active === id;
        if (isUsed) revision += 1;
        const isAlone = ids().every((one) => one === id);
        try {
          // First: with only the first key left and no list, it would count as chosen.
          if (!isAlone) write(person, { keys, active: isUsed ? null : active });
        } catch {
          // The person wants it gone, so that goes on without the list.
        }
        const isGone = slot(id).remove();
        if (isGone && isAlone) rmSync(listPath, { force: true });
        else if (isGone && !isAlone) write(person, notes(person));
        return isGone;
      } catch {
        return !slot(id).exists();
      }
    },
  };
}
export type ValKeyring = ReturnType<typeof valKeyring>;
