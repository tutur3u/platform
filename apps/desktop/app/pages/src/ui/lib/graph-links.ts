import type { Suggestion } from '../../review/types';

export type End = { id: string; title: string; collectionId: string };
/** One link in the review: a saved one, or a suggestion waiting for a decision. */
export interface LinkRow {
  key: string;
  left: End;
  right: End;
  /** What the link says. Rows with the same words belong together. */
  type: string;
  suggestion?: Suggestion;
  /** A link made by hand or accepted, which can be renamed and removed. */
  direct?: { id: string; label: string };
}
export interface RowGroup { key: string; record?: End; type?: string; rows: LinkRow[] }

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every row once: under the end that has more of the rows, or under its type. Bigger groups come first. */
export function groupRows(rows: LinkRow[], by: 'record' | 'type'): RowGroup[] {
  const groups = new Map<string, RowGroup>();
  const counts = new Map<string, number>();
  if (by === 'record') for (const { left, right } of rows) for (const end of [left, right]) counts.set(end.id, (counts.get(end.id) ?? 0) + 1);
  for (const row of rows) {
    const record = by === 'type' ? undefined : counts.get(row.right.id)! > counts.get(row.left.id)! ? row.right : row.left;
    const key = record?.id ?? row.type;
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, ...(record ? { record } : { type: row.type }), rows: [row] });
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || compare(a.record?.title ?? a.key, b.record?.title ?? b.key) || compare(a.key, b.key));
}

/** The first rows of the groups, cut at a number of rows, so a long list opens at once. */
export function firstRows(groups: RowGroup[], most: number): (RowGroup & { total: number })[] {
  let left = most;
  return groups.flatMap((group) => {
    if (left <= 0) return [];
    const rows = group.rows.slice(0, left);
    left -= rows.length;
    return [{ ...group, rows, total: group.rows.length }];
  });
}
