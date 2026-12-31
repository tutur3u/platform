/** As much of a task as says where it stands among the others. */
export interface Kin {
  id: string;
  parent?: string | null;
}

/**
 * The tasks that a list shows by themselves. A subtask waits below its parent
 * if that one is in the list as well, or is shown unfolded now. One that is
 * missing below its unfolded parent, because the app sends only so many at
 * once, stands by itself too.
 */
export function onTop<Row extends Kin>(
  rows: readonly Row[],
  unfolded: ReadonlyMap<string, readonly Row[]>
): Row[] {
  const here = new Set(rows.map(({ id }) => id));
  const shown = new Set([...unfolded.values()].flat().map(({ id }) => id));
  const top = rows.filter(
    ({ id, parent }) =>
      !parent || !here.has(parent) || (unfolded.has(parent) && !shown.has(id))
  );
  const below = new Set<string>();
  const look = (id: string) => {
    for (const child of unfolded.get(id) ?? []) {
      if (below.has(child.id)) continue;
      below.add(child.id);
      look(child.id);
    }
  };
  for (const { id } of top) look(id);
  return top.filter(({ id }) => !below.has(id));
}

/** The tasks of a list by their parent. Made once for each drawing of it. */
export const byParent = <Row extends Kin>(
  rows: readonly Row[]
): ReadonlyMap<string, readonly Row[]> =>
  Map.groupBy(rows, ({ parent }) => parent ?? '');

/** The open tasks of a list that wait below this one, on any level. */
export function waitingBelow<Row extends Kin>(
  id: string,
  waiting: ReadonlyMap<string, readonly Row[]>
): Row[] {
  const found: Row[] = [];
  const look = (one: string) => {
    for (const child of waiting.get(one) ?? []) {
      found.push(child);
      look(child.id);
    }
  };
  look(id);
  return found;
}
