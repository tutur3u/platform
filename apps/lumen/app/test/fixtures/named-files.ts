import { originalOf } from '../../src/chat-files/attached';
import type { Store } from '../../src/db/store';

/** What Send says of the files, with the original of each as the row above it names them. One who gives `originals`, also none, keeps them. */
export const named = <T extends object>(store: Store, page: unknown, pictures: T | undefined) => {
  const { ids = [] } = (page ?? {}) as { ids?: string[] };
  const originals = Object.fromEntries(ids.flatMap((id) => { const original = originalOf(store, id); return original ? [[id, original]] : []; }));
  return pictures && { ...(Object.keys(originals).length ? { originals } : {}), ...pictures };
};
