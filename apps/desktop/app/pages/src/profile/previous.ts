import type { Store } from '../db/store';
import { ME } from '../mind/types';
import { CHOSEN } from './organizations';
import type { FillOptions, ProjectChoice } from './types';

/** What may be read, with the sources the person left out by id. */
export const OPTIONS = 'profile.fill';
/** What filled fields said before, so filling them can be taken back. */
export const PREVIOUS = 'profile.fill.previous';
/** The same for organizations, by record id. */
export const PREVIOUS_ORGANIZATIONS = 'profile.fill.previous.organizations';
/** Names the person said are not their organization, so Lumen does not ask again. */
export const ANSWERED = 'profile.organizations.answered';
/** Stands for the organization a project was about, once nothing of it is left. No record has this id, so the project says that its choice is gone. */
const GONE = 'deleted';
type Previous = Record<string, { before: string; filled: string }>;

/**
 * For a record that is deleted for good. The kept texts go with the profile or organization itself, and so does every kept
 * text or answer that has a name of the record in it. `named` tells whether a text does. A choice of it, or to leave it out,
 * no longer has its id.
 */
export function forgetPrevious(store: Store, id: string, named: (text: string) => boolean) {
  // A damaged value goes as a whole, so it cannot stop the deletion.
  const keep = <T extends object>(key: string, empty: T, change: (saved: T) => object) => {
    let left: object = {};
    try { left = change(JSON.parse(store.getSetting(key) ?? 'null') as T | null ?? empty); } catch { /* Damaged. */ }
    store.setSetting(key, Object.keys(left).length ? JSON.stringify(left) : null);
  };
  const rest = (saved: Previous) => Object.fromEntries(Object.entries(saved).filter(([, { before, filled }]) => !named(before) && !named(filled)));
  keep<Previous>(PREVIOUS, {}, (saved) => id === ME ? {} : rest(saved));
  keep<Record<string, Previous>>(PREVIOUS_ORGANIZATIONS, {}, (all) => Object.fromEntries(Object.entries(all)
    .map(([key, saved]) => [key, key === id ? {} : rest(saved)] as const).filter(([, saved]) => Object.keys(saved).length)));
  keep<{ primary?: string | null; project?: ProjectChoice }>(CHOSEN, {}, (chosen) => ({
    ...chosen, ...(chosen.primary === id && { primary: null }), ...(chosen.project === id && { project: GONE }),
  }));
  keep<{ name: string }[]>(ANSWERED, [], (answers) => answers.filter(({ name }) => !named(name)));
  try {
    const options = JSON.parse(store.getSetting(OPTIONS) ?? '{}') as Partial<FillOptions>;
    if (options.sources?.includes(id)) store.setSetting(OPTIONS, JSON.stringify({ ...options, sources: options.sources.filter((key) => key !== id) }));
  } catch { /* A damaged one stays, as without it Lumen would read what the person left out. */ }
}
