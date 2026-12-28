import { APP_IDS, type AppId } from '../apps/list.ts';

/** The app that each kind of entry on this Mac belongs to. */
const APP_OF = {
  list: 'tasks',
  task: 'tasks',
  event: 'calendar',
  note: 'notes',
  contact: 'contacts',
  doc: 'docs',
  sheet: 'sheets',
  slides: 'slides',
  board: 'whiteboards',
  form: 'forms',
  'cms-collection': 'cms',
  'cms-entry': 'cms',
} as const satisfies Record<string, AppId>;

/** Null for a kind that this list doesn't know. A test looks for those. */
export const appOfKind = (kind: string): AppId | null =>
  Object.hasOwn(APP_OF, kind) ? APP_OF[kind as keyof typeof APP_OF] : null;

/** Apps that can show one entry when they are asked from outside. */
const OPENS_ENTRY: readonly AppId[] = [
  'tasks',
  'calendar',
  'notes',
  'docs',
  'sheets',
  'slides',
  'whiteboards',
  'forms',
  'cms',
  'contacts',
];
export const opensEntry = (app: AppId): boolean => OPENS_ENTRY.includes(app);

export type Group<One> = { app: AppId; found: One[] };

/**
 * What was found, by app. The groups stand in the order of the Apps page, so no
 * row moves to another place because an app has a better match than before.
 * Inside a group the best match comes first, as the search gives it.
 */
export function groupByApp<One extends { kind: string }>(
  found: readonly One[]
): Group<One>[] {
  return APP_IDS.flatMap((app) => {
    const mine = found.filter(({ kind }) => appOfKind(kind) === app);
    return mine.length > 0 ? [{ app, found: mine }] : [];
  });
}
