import { NotAllowed } from '../fields.ts';
import type { Choices, Counts, Ids } from '../import.ts';
import { copyId } from '../leaf.ts';
import type { Store } from '../store.ts';
import type { App, AppKind, FromApp, Given, Row } from './app.ts';
import { backWithin, insertEntry, isInUse } from './entries.ts';

/**
 * All that a person wrote, as one text, also what lies in another table. The
 * IDs of copies come from it: once it is released, it never changes.
 */
function wholeOf(kind: AppKind, fields: Given, inside: unknown): string {
  const own = kind.columns
    .filter((name) => !kind.where?.includes(name))
    .map((name) => fields[name] ?? null);
  return JSON.stringify(kind.pack ? [own, inside ?? null] : own);
}

/** The fields that point somewhere, with the IDs that those entries have here. */
function pointing(kind: AppKind, fields: Given, ids: Ids): Given {
  const found: Given = {};
  for (const [name, target] of Object.entries(kind.points ?? {})) {
    const id = fields[name];
    found[name] =
      typeof id === 'string' ? (ids.get(target)?.get(id) ?? id) : null;
  }
  return found;
}

/**
 * Brings back what is in the trash, those above first, so that a tree stays a
 * tree. What can't come back stays there.
 */
function bringBack(
  store: Store,
  kind: AppKind,
  wanted: ReadonlyMap<string, Given>,
  at: number,
  counts: Counts
): void {
  const row = store.db.prepare(`SELECT * FROM ${kind.table} WHERE id = ?`);
  const points = Object.entries(kind.points ?? {});
  const done = new Set<string>();
  const back = (id: string, to: Given) => {
    if (done.has(id)) return;
    done.add(id);
    const mine = row.get(id) as Row;
    for (const [name, target] of points) {
      const up = String(mine[name]);
      const above = target === kind.kind ? wanted.get(up) : undefined;
      if (above) back(up, above);
    }
    try {
      // With it comes what was deleted in the same step, and that counts too.
      counts.broughtBack += store.db.transaction(() => {
        for (const [name, target] of points) {
          const [now, next] = [mine[name], to[name]];
          if (typeof next !== 'string' || next === now) continue;
          // What it belongs to came in as a copy, so it follows there.
          if (!isInUse(store, target, now) && isInUse(store, target, next))
            store.db
              .prepare(`UPDATE ${kind.table} SET "${name}" = ? WHERE id = ?`)
              .run(next, id);
        }
        return backWithin(store, kind, id, at);
      })();
    } catch (error) {
      if (!(error instanceof NotAllowed)) throw error;
      counts.inTrash++;
    }
  };
  for (const [id, to] of wanted) back(id, to);
}

function bringKind(
  store: Store,
  kind: AppKind,
  entries: readonly FromApp[],
  at: number,
  choices: Choices,
  counts: Counts,
  ids: Ids
): void {
  const here = new Map(entries.map(({ id }) => [id, id]));
  ids.set(kind.kind, here);
  // One that moved to the account doesn't come in, and needs no table.
  if (entries.every(({ moved }) => moved)) {
    counts.moved += entries.length;
    return;
  }
  store.makeTable(kind.table);
  const row = store.db.prepare(`SELECT * FROM ${kind.table} WHERE id = ?`);
  const find = (id: string) => row.get(id) as Row | undefined;
  const added = new Map<string, Given>();
  const back = new Map<string, Given>();
  const own = Object.entries(kind.points ?? {})
    .filter(([, target]) => target === kind.kind)
    .map(([name]) => name);
  const add = (id: string, one: FromApp, trash: boolean) => {
    const { fields, created } = one;
    const given = { ...fields, ...pointing(kind, fields, ids) };
    // What it points to in its own kind may only come after it.
    for (const name of own) given[name] = null;
    insertEntry(store, kind, id, given, at, { created, trash });
    if (one.with !== undefined) kind.unpack?.(store, id, one.with);
    added.set(id, fields);
  };
  for (const one of entries) {
    const { id, fields, trash, moved } = one;
    const mine = find(id);
    if (moved || mine?.state === 'moved') {
      counts.moved++;
      continue;
    }
    if (!mine) {
      add(id, one, trash);
      if (trash) counts.trash++;
      counts.added++;
      continue;
    }
    const stays = mine.deleted_at === null ? 'here' : 'inTrash';
    if (trash) {
      counts[stays]++;
      continue;
    }
    const theirs = wholeOf(kind, fields, one.with);
    const known = { ...mine };
    for (const [name, to] of Object.entries(pointing(kind, fields, ids)))
      if (known[name] === to) known[name] = fields[name];
    if (wholeOf(kind, known, kind.pack?.(store.db, id)) === theirs) {
      if (stays === 'here' || !choices.broughtBack) counts[stays]++;
      else back.set(id, fields);
      continue;
    }
    const copy = copyId(id, theirs);
    const earlier = find(copy);
    if (earlier) counts[earlier.deleted_at === null ? 'here' : 'inTrash']++;
    else if (!choices.copies) {
      counts[stays]++;
      continue;
    } else {
      add(copy, one, false);
      counts.copied++;
    }
    // What lies in it follows, but not into the trash while the first is in use.
    if (earlier?.deleted_at == null || stays === 'inTrash') here.set(id, copy);
  }
  // Only now is it known where each of them went.
  if (own.length > 0) {
    const set = own.map((name) => `"${name}" = @${name}`).join(', ');
    const place = store.db.prepare(
      `UPDATE ${kind.table} SET ${set} WHERE id = @id`
    );
    for (const [id, fields] of added) {
      const to = pointing(kind, fields, ids);
      place.run({ id, ...Object.fromEntries(own.map((n) => [n, to[n]])) });
    }
  }
  for (const [id, fields] of back) back.set(id, pointing(kind, fields, ids));
  bringBack(store, kind, back, at, counts);
  counts.trash += kind.settle?.(store, [...added.keys()], at) ?? 0;
}

/**
 * Adds what is missing, as for the other entries: nothing is replaced, and
 * what differs comes in as a copy of its own. Inside one `write`.
 */
export function bringEntries(
  store: Store,
  kinds: readonly AppKind[],
  files: ReadonlyMap<string, FromApp[]>,
  at: number,
  choices: Choices,
  counts: Counts,
  ids: Ids
): void {
  for (const kind of kinds) {
    const entries = files.get(kind.kind) ?? [];
    if (entries.length > 0)
      bringKind(store, kind, entries, at, choices, counts, ids);
  }
}

export function bringApp(
  store: Store,
  app: App,
  files: ReadonlyMap<string, FromApp[]>,
  at: number,
  choices: Choices,
  counts: Counts,
  ids: Ids = new Map()
): void {
  if (app.bring) app.bring(store, files, at, choices, counts, ids);
  else bringEntries(store, app.kinds, files, at, choices, counts, ids);
}
