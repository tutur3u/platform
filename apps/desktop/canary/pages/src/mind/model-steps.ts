import type { EventKind } from './types';

/** Kinds of which a model does many small ones in a row. Nothing about them can be undone, and none of them says that something went wrong. */
const STEPS: readonly EventKind[] = ['understood', 'suggested', 'compared'];
/** Two of one kind that are no further apart belong together. Work that goes on takes one step a minute, and new work rests longer than this. */
const TOGETHER = 10 * 60_000;

interface Step { id: number; ts: number; kind: EventKind }

export const isModelStep = (kind: EventKind) => STEPS.includes(kind);
/** Whether `older` is one more step of the work that `newer` is the oldest known step of. */
export const goesOn = (newer: Step | undefined, older: Step) =>
  newer !== undefined && isModelStep(older.kind) && newer.kind === older.kind && newer.ts - older.ts <= TOGETHER;

/** Entries, newest first, with the steps of one work as one row where its newest step stood. Every other entry keeps its own row. */
export function timelineRows<Entry extends Step>(entries: Entry[]): Entry[][] {
  const rows: Entry[][] = [];
  const open = new Map<EventKind, Entry[]>();
  for (const entry of entries) {
    const row = open.get(entry.kind);
    if (row && goesOn(row.at(-1), entry)) { row.push(entry); continue; }
    const own = [entry];
    rows.push(own);
    open.set(entry.kind, own);
  }
  return rows;
}
