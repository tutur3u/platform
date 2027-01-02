import type { AppId } from '../../shared/apps/list.ts';
import { appOfKind } from '../../shared/search/groups.ts';
import { tablesOfKinds } from './apps/kinds.ts';
import { type Store, TABLE } from './store.ts';

/** A list alone is nothing yet: every planner starts with some. */
const { list: _, ...ENTRIES } = TABLE;

/**
 * Whether this app has entries on this Mac: not in the trash, and not moved to
 * an account. An app that this list doesn't know may have some, so it says yes.
 */
export function holdsAny(store: Store, app: AppId): boolean {
  const all = [...Object.entries(ENTRIES), ...tablesOfKinds()];
  const mine = all.filter(([kind]) => appOfKind(kind) === app);
  if (mine.length === 0) return true;
  return mine.some(
    ([, table]) =>
      store.hasTable(table) &&
      store.db
        .prepare(
          `SELECT 1 FROM ${table} WHERE deleted_at IS NULL AND state = 'here' LIMIT 1`
        )
        .get() !== undefined
  );
}

/** Null without a planner, or if a damaged file can't say it. */
export function mayHold(store: Store | null, app: AppId): boolean | null {
  try {
    return store && holdsAny(store, app);
  } catch {
    // It may hold some. The rest of the Apps page still opens.
    return null;
  }
}
