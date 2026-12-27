import type { Screen } from './calls.ts';
import { isId } from './fields.ts';
import type { Store } from './store.ts';

/** What the search found, for the page that opens it. */
export type Hit = { kind: 'list' | 'task' | 'event'; id: string };

const KINDS: Record<Screen, readonly Hit['kind'][]> = {
  home: [],
  tasks: ['task', 'list'],
  calendar: ['event'],
};

/** Null: this screen has no such entry, and only the screen opens. */
export function hitOf(
  store: Pick<Store, 'read'> | null,
  screen: Screen,
  id: string | undefined
): Hit | null {
  if (!store || !isId(id)) return null;
  const kind = KINDS[screen].find(
    (one) => store.read(one, id)?.deleted_at === null
  );
  return kind ? { kind, id } : null;
}

/** Kept until the page asks how things stand, and given to it once. */
export class OneHit {
  #hit: Hit | null = null;

  keep(hit: Hit | null): void {
    this.#hit = hit;
  }

  take(): { hit?: Hit } {
    const hit = this.#hit;
    this.#hit = null;
    return hit ? { hit } : {};
  }
}
