/** A document as the store lists it. */
export interface Leaf {
  id: string;
  title: string;
  line: string;
  parent: string | null;
  position: number;
  changed_at: number;
}
export interface Shown extends Leaf {
  /** 0 at the top. */
  level: number;
  hasInside: boolean;
  isUnfolded: boolean;
}

/** At the top the one changed last comes first. Inside a page they stay in one order, like the chapters of a book. */
function sorted(rows: Leaf[], isTop: boolean, language: string): Leaf[] {
  const names = new Intl.Collator(language, { numeric: true });
  return rows.toSorted(
    (a, b) =>
      a.position - b.position ||
      (isTop
        ? b.changed_at - a.changed_at
        : names.compare(a.title.trim(), b.title.trim())) ||
      (a.id < b.id ? -1 : 1)
  );
}

/**
 * The pages one below the other, without what is folded away. A page whose parent is not in the list stands at the
 * top, so that none is ever missing.
 */
export function treeOf(
  rows: Leaf[],
  unfolded: ReadonlySet<string>,
  language = 'en'
): Shown[] {
  const known = new Set(rows.map(({ id }) => id));
  const inside = new Map<string, Leaf[]>();
  const top: Leaf[] = [];
  for (const row of rows) {
    if (row.parent === null || !known.has(row.parent)) {
      top.push(row);
      continue;
    }
    const others = inside.get(row.parent);
    if (others) others.push(row);
    else inside.set(row.parent, [row]);
  }
  const reached = new Set<string>();
  const shown: Shown[] = [];
  const walk = (all: Leaf[], level: number, isSeen: boolean) => {
    for (const row of sorted(all, level === 0, language)) {
      if (reached.has(row.id)) continue;
      reached.add(row.id);
      const below = inside.get(row.id) ?? [];
      const isUnfolded = unfolded.has(row.id);
      if (isSeen)
        shown.push({ ...row, level, hasInside: below.length > 0, isUnfolded });
      walk(below, level + 1, isSeen && isUnfolded);
    }
  };
  walk(top, 0, true);
  // The store allows no circle. If a file has one all the same, its pages still show.
  for (const row of rows) if (!reached.has(row.id)) walk([row], 0, true);
  return shown;
}

/** The pages that a page lies in. */
export function above(rows: Leaf[], id: string | undefined): string[] {
  const parents = new Map(rows.map((row) => [row.id, row.parent]));
  const found: string[] = [];
  for (let next = id && parents.get(id); next; next = parents.get(next)) {
    if (found.includes(next) || next === id) break;
    found.push(next);
  }
  return found;
}
