import type { Store } from '../db/store';
import { SAID } from '../mind/types';

/** Set once a person skips the page a new Lumen opens on. The name is from the dialog that was here before. */
export const START_SKIPPED = 'onboarding.dismissed';

/** Whether anything was added. A profile alone does not count, and an example only when asked for. */
export function hasData(store: Store, examples: boolean) {
  return Boolean(store.db.query('SELECT 1 FROM raw_inputs LIMIT 1').get())
    || store.listCollections().some(({ id, count }) => count > 0 && !SAID.includes(id) && (examples || !store.getSetting(`scenario.${id}`)));
}
