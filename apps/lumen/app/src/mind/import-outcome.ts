import type { LinkedRecord } from '../db/links';
import type { Store } from '../db/store';
import type { DataQuestion } from '../questions/types';
import type { ReviewService } from '../review/service';
import { connectedIds, linksOf } from './connections';
import { filesOf, recordsOf, source } from './import-report';
import { type NotRead, notRead, type QuestionMaker } from './import-result';
import { FILE_KINDS, type FileKind, kindOf } from './import-states';
import type { Sources } from './sources';

/** What the files of one source turned into. Every number is counted from what is stored now. */
export interface ImportOutcome {
  /** Files by kind and what became of them, the kind with the most first. Files no longer there are left out. */
  kinds: { kind: FileKind; done: number; skipped: number; failed: number; waiting: number }[];
  /** The files that became a record, by how that record is now. `deleted` also holds those moved to another dataset, which get a new record there. They add up to every `done` above. */
  records: { linked: number; alone: number; deleted: number };
  /** Records of these files by dataset, the most first. */
  types: { collectionId: string; n: number }[];
  /** Files that were not read, by reason. */
  notRead: NotRead[];
  /** Questions already made from these records. Nothing is sent to find them. */
  questions: DataQuestion[];
  /** Links of those records. `among` and the ones in `to` add up to `total`. */
  links: { total: number; among: number; to: { collectionId: string; links: number }[] };
  /** The records from elsewhere with the most links to them. */
  most: { record: LinkedRecord; links: number }[];
  /** What waits for an answer about at least one of those records. */
  open: { connect: number; duplicate: number; verify: number; facts: number };
}

const MOST = 5;
const QUESTIONS = 3;

export function importOutcome(store: Store, sources: Sources, review: ReviewService, id: string, questions?: Pick<QuestionMaker, 'about'>): ImportOutcome {
  source(sources, id);
  const { rows, waiting } = filesOf(store, sources, id);
  const kinds = new Map(FILE_KINDS.map((kind) => [kind, { kind, done: 0, skipped: 0, failed: 0, waiting: 0 }]));
  for (const row of rows) if (row.state !== 'missing' && row.state !== 'unneeded') kinds.get(kindOf(row.path))![row.state] += 1;
  for (const path of waiting) kinds.get(kindOf(path))!.waiting += 1;
  const total = (item: ImportOutcome['kinds'][number]) => item.done + item.skipped + item.failed + item.waiting;

  const ids = recordsOf(store, id);
  // Records of files that are not there any more or wait to be read again are not part of the files counted here.
  const made = rows.filter((row) => row.state === 'done').map((row) => row.record);
  const { links, among, others } = linksOf(store, ids);
  const connected = connectedIds(store);
  const live = made.filter((record) => record !== null && ids.has(record));
  const linked = live.filter((record) => connected.has(record!)).length;

  const to = new Map<string, number>();
  const collection = store.db.query('SELECT collection_id AS id FROM records WHERE id = ?');
  const types = store.db.query('SELECT collection_id AS collectionId, count(*) AS n FROM records WHERE deleted = 0 AND id IN (SELECT value FROM json_each(?)) GROUP BY 1 ORDER BY n DESC, 1').all(JSON.stringify([...ids])) as ImportOutcome['types'];
  for (const [other, count] of others) {
    const found = (collection.get(other) as { id: string }).id;
    to.set(found, (to.get(found) ?? 0) + count);
  }
  const open = { connect: 0, duplicate: 0, verify: 0, facts: 0 };
  for (const item of review.report().items) if (ids.has(item.left.id) || ids.has(item.right.id)) open[item.kind] += 1;
  const facts = store.db.query(`SELECT s.record_id AS id, count(*) AS n FROM facts s JOIN facts f ON f.id = s.replaces AND f.state = 'current'
    WHERE s.state = 'suggested' GROUP BY s.record_id`).all() as { id: string; n: number }[];
  for (const fact of facts) if (ids.has(fact.id)) open.facts += fact.n;
  return {
    kinds: [...kinds.values()].filter(total).sort((a, b) => total(b) - total(a) || FILE_KINDS.indexOf(a.kind) - FILE_KINDS.indexOf(b.kind)),
    records: { linked, alone: live.length - linked, deleted: made.length - live.length },
    types, notRead: notRead(store, sources, JSON.stringify([id]), 0), questions: questions?.about(ids).slice(0, QUESTIONS) ?? [],
    links: { total: links, among, to: [...to].map(([collectionId, count]) => ({ collectionId, links: count })).sort((a, b) => b.links - a.links || a.collectionId.localeCompare(b.collectionId)) },
    most: [...others].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MOST)
      .flatMap(([other, count]) => { const record = store.links.describe(other); return record ? [{ record, links: count }] : []; }),
    open,
  };
}
