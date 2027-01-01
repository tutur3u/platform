import { choicesNow } from '../choices/now.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { failure } from './calls.ts';
import type { ThisMac } from './this-mac.ts';

/** The page draws no more rows than this. */
const MOST_ROWS = 2_000;

/** Only tasks and lists. The whole trash holds entries of other apps too. */
const TRASH = `SELECT * FROM (
    SELECT 'list' AS kind, id, name, deleted_at
    FROM lists WHERE deleted_at IS NOT NULL AND state = 'here'
    UNION ALL
    SELECT 'task' AS kind, id, name, deleted_at
    FROM tasks WHERE deleted_at IS NOT NULL AND state = 'here'
  ) ORDER BY deleted_at DESC, kind, id LIMIT ${MOST_ROWS}`;

const isNothing = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Reflect.ownKeys(value).length === 0;

/**
 * What the page of Tasks reads beside the calls that every app has. Neither of
 * them changes anything, and neither takes a value.
 */
export function taskTable(
  mac: Pick<ThisMac, 'situation' | 'store'>,
  isSignedIn: () => boolean
): OwnTable {
  return {
    names: ['taskTrash', 'taskChoices'],
    async run(name, value) {
      if (!isNothing(value)) return { ok: false, why: 'failed' };
      try {
        if (name === 'taskChoices') {
          const all = await choicesNow();
          const some = {
            'tasks.sendKey': all['tasks.sendKey'],
            'tasks.reviewDates': all['tasks.reviewDates'],
            'tasks.sounds': all['tasks.sounds'],
            'tasks.volume': all['tasks.volume'],
            'calendar.firstDay': all['calendar.firstDay'],
            'calendar.hours': all['calendar.hours'],
          };
          return { ok: true, value: { ...some, signedIn: isSignedIn() } };
        }
        // Until the app knows what is there, nothing may look empty.
        if ((await mac.situation()).is !== 'ready')
          return { ok: false, why: 'failed' };
        // Before the first entry there is no store, and nothing is made for a look.
        const rows = mac.store?.db.prepare(TRASH).all() ?? [];
        return { ok: true, value: rows };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
