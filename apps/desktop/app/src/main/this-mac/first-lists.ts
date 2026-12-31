import { randomUUID } from 'node:crypto';
import type { Db } from './database.ts';
import type { StoreOptions } from './store.ts';

/** The lists every new place starts with. */
export function firstLists(
  db: Db,
  options: Pick<StoreOptions, 'names' | 'now'>
) {
  const at = options.now().getTime();
  const add = db.prepare(
    `INSERT INTO lists (id, name, status, colour, position, created_at, changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const { todo, done } = options.names;
  add.run(randomUUID(), todo, 'not_started', 'GRAY', 0, at, at);
  add.run(randomUUID(), done, 'done', 'GREEN', 1, at, at);
}

/** The date on the wall, not in UTC. */
export function localDate(at: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
