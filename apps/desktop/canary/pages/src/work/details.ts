import type { Store } from '../db/store';
import { UNREAD, unsettled } from '../mind/import-many';
import type { Sources } from '../mind/sources';
import { MOVED } from '../mind/types';
import type { FinderResult } from '../review/types';

/** Files that could not be read for one reason. `again`: those of them that Lumen can open once more, since it still knows where they are. */
export interface Problem { reason: string; n: number; again: number }
/** Work that ended, newest first. */
export interface Ended {
  id: string;
  kind: 'read' | 'connect' | 'summary' | 'compare';
  at: number;
  /** Records added and changed, or records a model read, or connections it found. */
  added?: number; updated?: number; count?: number; found?: number;
  name?: string; source?: string; model?: string;
}
export interface WorkDetails { problems: Problem[]; ended: Ended[] }

const KINDS = { added: 'read', updated: 'read', suggested: 'connect', understood: 'summary', compared: 'compare' } as const;
/** One look through a folder writes its entries together. */
const TOGETHER = 1_000;
const SHOWN = 6;
const ENTRIES = 60;

/** From what is stored already: the files with their reasons, and Activity. Files that were only moved changed no record's content. */
export function workDetails(store: Store, sources: Sources, last: FinderResult | null): WorkDetails {
  const waiting = JSON.stringify(sources.list().flatMap(({ id }) => [...unsettled(sources, id)].map((path) => `${id} ${path}`)));
  const problems = store.db.query(`SELECT coalesce(f.reason, 'data_file_invalid') AS reason, count(*) AS n, sum(s.kind != 'upload' AND NOT s.paused) AS again
    FROM mind_files f JOIN mind_sources s ON s.id = f.source_id WHERE ${UNREAD} AND f.source_id || ' ' || f.path NOT IN (SELECT value FROM json_each(?))
    GROUP BY 1 ORDER BY n DESC, reason`).all(waiting) as Problem[];
  const rows = store.db.query(`SELECT e.id, e.ts, e.kind, e.count, e.detail, s.id AS source, s.name FROM mind_events e LEFT JOIN mind_sources s ON s.id = e.source_id
    WHERE e.kind IN (SELECT value FROM json_each(?)) AND NOT (e.kind = 'updated' AND e.detail IS ?) ORDER BY e.id DESC LIMIT ?`).all(JSON.stringify(Object.keys(KINDS)), MOVED, ENTRIES) as
    { id: number; ts: number; kind: keyof typeof KINDS; count: number; detail: string | null; source: string | null; name: string | null }[];
  const ended: Ended[] = [];
  for (const { id, ts, kind, count, detail, source, name } of rows) {
    const before = ended.at(-1);
    if (KINDS[kind] !== 'read') ended.push({ id: String(id), kind: KINDS[kind], at: ts, count, ...(detail && { model: detail }) });
    // A folder that is not connected any more has no page and no name.
    else if (source && before?.source === source && before[kind as 'added'] === undefined && before.at - ts < TOGETHER) before[kind as 'added'] = count;
    else if (source) ended.push({ id: String(id), kind: 'read', at: ts, [kind]: count, source, name: name ?? undefined });
  }
  // A run the person started is not in Activity.
  if (last && !last.error) ended.push({ id: `run:${last.at}`, kind: 'connect', at: last.at, count: last.done, found: last.found, model: last.model.model });
  return { problems, ended: ended.sort((a, b) => b.at - a.at).slice(0, SHOWN) };
}
