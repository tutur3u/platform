import type { RelationshipStore } from '../db/relationships';
import type { Store, StoredRecord } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { REPEAT } from '../domain/repeat';
import { repeatIn } from '../domain/repeat-records';
import type { EmbeddingService } from '../embeddings/service';
import { SAID } from '../mind/types';
import { Ideas } from '../review/ideas';
import type { ReviewService } from '../review/service';
import { knownChoice } from '../ui/lib/choices';
import { dayOf } from '../ui/lib/dates';
import { dueField } from '../ui/lib/due-field';
import { isAsOf, isEmpty } from '../ui/lib/record-values';
import { birthdayFacts } from './birthdays';
import { repeatFacts, rhythmFacts } from './repeats';
import type { Fact, QuestionKind } from './types';

const DAY = 86_400_000;
export const TASKS = 'default-tasks';
export const RULES = {
  /** Linked work due within this many days is worth a line. */
  soon: 14,
  /** Days after which "correct as of" is worth checking again. */
  stale: 14,
  /** A field counts as usual when this share of at least `others` records has it. */
  share: 0.6, others: 4, sample: 500,
  /** Records both link to, and how many links make one of those too common to say anything. */
  shared: 2, hub: 30,
  neighbours: 200,
} as const;

const FINISHED = new Set(['done', 'complete', 'completed', 'closed', 'inactive', 'archived', 'cancelled', 'canceled', 'rejected']);
const FINISHED_VI = new Set(['xong', 'đã xong', 'hoàn thành', 'đã hoàn thành', 'đã đóng', 'đã hủy', 'đã huỷ', 'lưu trữ', 'đã lưu trữ', 'ngừng', 'đã ngừng']);
/** The known choices that say something is still to do. "Approved", "active" or a status in the person's own words does not say it. */
const OPEN = new Set(['todo', 'to_do', 'open', 'new', 'planned', 'not_started', 'draft', 'in_progress', 'in_review', 'pending', 'waiting', 'on_hold', 'paused', 'blocked', 'overdue', 'unconfirmed']);
const STATUS_KEY = /^(status|state|stage)$/;
const STATUS_LABEL = /^(status|state|stage|trạng thái|tình trạng|giai đoạn)$/i;

/** The field that says how far along a record is. */
export const isStatus = (field: Field) => STATUS_KEY.test(field.key) || STATUS_LABEL.test(field.label.trim());

/** Whether the record's own status says it is over. Only the status field is read, never the text. */
export function finished(fields: Field[], data: RecordData) {
  return fields.some((field) => {
    const value = data[field.key];
    if (field.type === 'boolean') return field.key === 'done' && value === true;
    if (field.type !== 'choice' && field.type !== 'text') return false;
    if (typeof value !== 'string' || !isStatus(field)) return false;
    const known = knownChoice(value);
    return known ? FINISHED.has(known) : FINISHED_VI.has(value.trim().normalize('NFC').toLocaleLowerCase('vi'));
  });
}

/** Whether the record's own status says it is still to do. Without such a status nothing is known, so this is not the opposite of `finished`. */
export function unfinished(fields: Field[], data: RecordData) {
  return fields.some((field) => {
    const value = data[field.key];
    return (field.type === 'choice' || field.type === 'text') && typeof value === 'string' && isStatus(field) && OPEN.has(knownChoice(value) ?? '');
  });
}

/** A day as YYYY-MM-DD where the person is. */
export function localDay(time: number) {
  return new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

interface Services { store: Store; relationships: RelationshipStore; review: ReviewService; embeddings: EmbeddingService }

/** Reads what is already saved about a record and around it. No model is asked and nothing is written. */
export function readFacts({ store, relationships, review, embeddings }: Services, record: StoredRecord, now: number) {
  const { db, links } = store;
  const today = localDay(now);
  const days = (date: string) => Math.round((dayOf(date)! - dayOf(today)!) / DAY);
  const collections = new Map(store.listCollections().map((item) => [item.id, item]));
  const { fields } = collections.get(record.collectionId) ?? store.getCollection(record.collectionId);
  const over = finished(fields, record.data);
  const around = links.neighbours([record.id], RULES.neighbours);
  const facts: Fact[] = [];

  const work: (Fact & { rank: number })[] = [];
  const consider = (id: string, collectionId: string, data: RecordData, own: boolean) => {
    const owner = collections.get(collectionId);
    const due = owner && dueField(owner.fields);
    if (!owner || !(owner.kind === 'tasks' || due) || finished(owner.fields, data)) return;
    const value = due && data[due.key];
    const date = typeof value === 'string' && dayOf(value) !== null ? value : undefined;
    const left = date === undefined ? null : days(date);
    if (own && (left === null || left > RULES.soon)) return;
    const kind = left !== null && left < 0 ? 'overdue' : left !== null && left <= RULES.soon ? 'soon' : 'open';
    const other = own ? null : links.describe(id);
    if (!own && !other) return;
    work.push({
      key: `${kind}:${id}:${date ?? ''}`, kind, record: other, ...(date && { date }), ...(due && { field: due.key }),
      task: collectionId === TASKS, ...(date && repeatIn(collectionId, data) && { value: String(data.repeat) }), rank: left ?? 10_000,
    });
  };
  if (!over) consider(record.id, record.collectionId, record.data, true);
  const rows = db.query('SELECT id, collection_id, data FROM records WHERE deleted = 0 AND id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(around)) as { id: string; collection_id: string; data: string }[];
  for (const row of rows) consider(row.id, row.collection_id, JSON.parse(row.data) as RecordData, false);
  work.sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : 1));
  for (const { rank: _, ...fact } of work) facts.push(over ? { ...fact, key: `leftover:${fact.record!.id}`, kind: 'leftover' } : fact);
  if (over) return { facts, finished: true, questions: [] as QuestionKind[], around };

  const birthdays = birthdayFacts(store, record, fields, around, today, RULES.soon);
  facts.unshift(...birthdays.filter((fact) => fact.kind === 'birthday'));
  facts.push(...birthdays.filter((fact) => fact.kind === 'birth'), ...repeatFacts(store, record, fields, today, RULES.soon), ...rhythmFacts(store, record, fields, today));

  const asOf = fields.find((field) => isAsOf(field) && dayOf(record.data[field.key]) !== null);
  const known = asOf && String(record.data[asOf.key]).trim();
  if (asOf && known && days(known) < -RULES.stale) {
    const { n } = db.query('SELECT count(*) AS n FROM records WHERE deleted = 0 AND updated_at >= ? AND id IN (SELECT value FROM json_each(?))')
      .get(new Date(`${known}T00:00:00`).getTime() + DAY, JSON.stringify(around)) as { n: number };
    facts.push({ key: `stale:${asOf.key}:${known}`, kind: 'stale', record: null, date: known, field: asOf.key, n });
  }

  // A pair the person turned down or separated is not offered again in another form.
  const ideas = new Ideas(store);
  const linkable = canLink(store, relationships, record.id);
  const named = new Set<string>();
  if (ideas.open().some((idea) => idea.source === record.id || idea.target === record.id)) {
    for (const item of review.report().items) {
      if (item.left.id !== record.id && item.right.id !== record.id) continue;
      const other = item.left.id === record.id ? item.right : item.left;
      named.add(other.id);
      facts.push({ key: item.key, kind: item.kind === 'connect' ? 'link' : item.kind, record: links.describe(other.id), label: item.label, reason: item.reason });
    }
  }
  const offer = (id: string) => !named.has(id) && linkable(id);
  for (const { id, n } of sharing(store, record.id, around)) {
    const other = links.describe(id);
    if (!other || SAID.includes(other.collectionId) || !offer(id)) continue;
    named.add(id);
    facts.push({ key: `near:${id}`, kind: 'near', record: other, n });
  }
  for (const { record: other, via } of embeddings.related(record.id, '20').related) {
    if (via === 'link' || SAID.includes(other.collectionId) || !offer(other.id)) continue;
    facts.push({ key: `similar:${other.id}`, kind: 'similar', record: other, via });
  }
  for (const { field, n, of } of usual(store, record, fields)) facts.push({ key: `empty:${field}`, kind: 'empty', record: null, field, n, of });

  const { n: versions } = db.query('SELECT count(*) AS n FROM record_versions WHERE record_id = ? AND deleted = 0').get(record.id) as { n: number };
  const questions: QuestionKind[] = [
    ...(work.length ? ['open' as const] : []), ...(facts.some((fact) => fact.kind === 'stale') ? ['stale' as const] : []),
    ...(versions > 1 ? ['changed' as const] : []), ...(around.length > 1 ? ['together' as const] : []),
  ];
  return { facts, finished: false, questions: questions.slice(0, 3), around };
}

/** Whether a record may be offered as a link: not linked now, and never separated or turned down by the person. */
export function canLink(store: Store, relationships: RelationshipStore, from: string) {
  const ideas = new Ideas(store);
  const removed = store.db.query("SELECT 1 FROM record_relationships WHERE status = 'removed' AND ((source_id = ?1 AND target_id = ?2) OR (source_id = ?2 AND target_id = ?1))");
  return (id: string) => id !== from && !relationships.linked(from, id) && ideas.pair(from, id)?.state !== 'skipped' && !removed.get(from, id);
}

/** Unlinked records that link to several of the same records. */
function sharing(store: Store, id: string, around: string[]) {
  return store.db.query(`
    WITH near AS (SELECT value AS id FROM json_each(?1)), edge AS (
      SELECT source_id AS other, target_id AS via FROM links WHERE target_id IN (SELECT id FROM near)
      UNION SELECT target_id, source_id FROM links WHERE source_id IN (SELECT id FROM near) AND target_id IS NOT NULL
      UNION SELECT source_id, target_id FROM record_relationships WHERE status = 'active' AND target_id IN (SELECT id FROM near)
      UNION SELECT target_id, source_id FROM record_relationships WHERE status = 'active' AND source_id IN (SELECT id FROM near))
    SELECT other AS id, count(*) AS n FROM edge
    WHERE other != ?2 AND other NOT IN (SELECT id FROM near) AND via IN (SELECT via FROM edge GROUP BY via HAVING count(*) <= ?3)
    GROUP BY other HAVING n >= ?4 ORDER BY n DESC, other LIMIT 10`)
    .all(JSON.stringify(around), id, RULES.hub, RULES.shared) as { id: string; n: number }[];
}

/** Empty fields that most other records of the dataset have filled in, the most usual first. */
function usual(store: Store, record: StoredRecord, fields: Field[]) {
  const open = fields.slice(1).filter((field) => field.type !== 'boolean' && field.key !== REPEAT.key && isEmpty(record.data[field.key]));
  if (!open.length) return [];
  const row = store.db.query(`SELECT count(*) AS total, ${open.map((field, n) => `sum(coalesce(json_extract(data, '$.${field.key}'), '') != '') AS f${n}`).join(', ')}
    FROM (SELECT data FROM records WHERE collection_id = ? AND id != ? AND deleted = 0 AND synthetic = ? ORDER BY updated_at DESC LIMIT ?)`)
    .get(record.collectionId, record.id, record.synthetic ? 1 : 0, RULES.sample) as Record<string, number>;
  const of = row.total!;
  if (of < RULES.others) return [];
  return open.map((field, index) => ({ field: field.key, n: row[`f${index}`]!, of })).filter(({ n }) => n / of >= RULES.share).sort((a, b) => b.n - a.n);
}
