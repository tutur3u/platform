import { createHash } from 'node:crypto';
import { RecordTimelines } from '../data/record-timeline';
import type { Collection, Store, StoredRecord } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { REPEAT } from '../domain/repeat';
import { Facts } from '../facts/service';
import { SAID } from '../mind/types';
import { knownChoice } from '../ui/lib/choices';
import { dayOf } from '../ui/lib/dates';
import { dueField } from '../ui/lib/due-field';
import { finished, isStatus, localDay, RULES } from './facts';
import { type Evidence, type Insight, INSIGHTS } from './types';

const DAY = 86_400_000;
const EVENTS = 'default-events';
/** A record and its first version are written together, so their times are this close at most. */
const TOGETHER = 5_000;
export const INSIGHT_RULES = {
  /** A due date that was put off this often says something. Once is ordinary. */
  moves: 2,
  /** Days with a status such as "waiting" or "blocked", and how far away a due date may be for that to matter. */
  waiting: 14, near: 14,
  /** Days without any change, and how many times the usual pause that has to be. */
  quiet: 30, calm: 3, rhythm: 4,
  /** Changes made by something other than the person are news for this many days. */
  recent: 7,
  /** Linked tasks that make a record more than one of two things that are linked. */
  tasks: 2,
  /** Linked records looked at, versions read of each, insights of one kind about linked records, insights in all, and evidence of each. */
  linked: 60, versions: 200, alike: 2, kept: 6, evidence: 5,
} as const;

/** Statuses that wait for someone. "On hold" and "paused" are a decision, so they are left alone. */
const WAITING = new Set(['waiting', 'blocked', 'pending', 'in_review']);
/** Statuses that say it is going on. A plan or a draft may rest. */
const GOING = new Set(['active', 'open', 'in_progress']);
const DONE = ['done', 'complete', 'completed', 'closed'];

interface Item { id: string; collection: Collection; data: RecordData; own: boolean; due?: Field; date?: string; plan?: { key: string; day: string }; status?: Field; says?: string; over: boolean; createdAt: number; updatedAt: number }
type Found = Omit<Insight, 'key' | 'state' | 'record'> & { about: Item; extra?: string; now?: string | number };

const short = (parts: string[]) => createHash('sha256').update([...parts].sort().join()).digest('hex').slice(0, 16);
const between = (from: string, to: string) => Math.round((dayOf(to)! - dayOf(from)!) / DAY);
/** SQL for a value of a version. The key of a field is a parameter, never part of the statement. */
const VALUE = "json_extract(data, '$.' || ?2)";

/** The record an insight is about, from its key. An answer is kept there, so it counts wherever the insight would show. */
export const insightHome = (key: string) => /^insight:[a-z]+:([\w-]+)(?=[:@]|$)/.exec(key)?.[1];

/**
 * What stored data shows about a record and its linked work: two values that contradict each other, a change the person did
 * not make, dates that do not fit, waiting, putting off, and silence. Everything is counted here from dates, statuses, links
 * and facts. No model is asked, nothing is written, and an insight without records that show it does not exist.
 */
export function readInsights(store: Store, record: StoredRecord, around: string[], now: number): Insight[] {
  const { db } = store;
  const today = localDay(now);
  const collections = new Map(store.listCollections().map((item) => [item.id, item]));
  const itemOf = (id: string, collectionId: string, data: RecordData, { createdAt, updatedAt }: Pick<StoredRecord, 'createdAt' | 'updatedAt'>, own: boolean): Item | null => {
    const collection = collections.get(collectionId);
    if (!collection) return null;
    const { fields } = collection;
    const due = dueField(fields);
    const value = due && data[due.key];
    const status = fields.find((field) => (field.type === 'choice' || field.type === 'text') && isStatus(field) && typeof data[field.key] === 'string');
    const start = collectionId === EVENTS && String(data.start_date ?? '') >= today ? String(data.start_date) : undefined;
    const date = typeof value === 'string' && dayOf(value) !== null ? value : undefined;
    return {
      id, collection, data, own, due, date, status, createdAt, updatedAt, over: finished(fields, data),
      plan: date ? { key: due!.key, day: date } : start && dayOf(start) !== null ? { key: 'start_date', day: start } : undefined, says: status && knownChoice(String(data[status.key])),
    };
  };
  const self = itemOf(record.id, record.collectionId, record.data, record, true);
  if (!self || self.over) return [];
  const linked = (db.query('SELECT id, collection_id, data, created_at AS createdAt, updated_at AS updatedAt FROM records WHERE deleted = 0 AND id IN (SELECT value FROM json_each(?)) ORDER BY updated_at DESC, id')
    .all(JSON.stringify(around)) as { id: string; collection_id: string; data: string; createdAt: number; updatedAt: number }[])
    .flatMap((row) => itemOf(row.id, row.collection_id, JSON.parse(row.data) as RecordData, row, false) ?? []);
  const work = linked.filter((item) => !item.over && !SAID.includes(item.collection.id) && (item.collection.kind === 'tasks' || item.due || item.plan || item.status))
    .sort((a, b) => (a.date ?? '9') < (b.date ?? '9') ? -1 : (a.date ?? '9') > (b.date ?? '9') ? 1 : 0).slice(0, INSIGHT_RULES.linked);
  const tasks = linked.filter((item) => item.collection.kind === 'tasks');
  const show = (item: Item) => store.links.describe(item.id)!;
  const found: Found[] = [];

  found.push(...clashes(store, self, now));
  for (const item of [self, ...work]) {
    const facts = [changed(store, item, now, today), waiting(store, item, today), putOff(store, item, today)];
    for (const fact of facts) if (fact) found.push(fact);
  }

  // Something with a day to be done by is work. A person or a note can be active without anything to finish.
  const doable = self.collection.kind === 'tasks' || Boolean(self.due);
  const container = self.collection.kind !== 'tasks' && tasks.length >= INSIGHT_RULES.tasks;
  const later = container && self.date && self.date >= today ? tasks.filter((item) => !item.over && item.date && item.date > self.date!) : [];
  if (later.length) {
    later.sort((a, b) => a.date! < b.date! ? 1 : -1);
    found.push({ kind: 'order', about: self, n: later.length, date: self.date, field: self.due!.key, now: later[0]!.id,
      evidence: later.slice(0, INSIGHT_RULES.evidence).map((item) => ({ record: show(item), date: item.date })) });
  }
  const going = self.says !== undefined && (GOING.has(self.says) || WAITING.has(self.says));
  // With more linked records than were read, nobody can say that all of them are done or quiet.
  const whole = around.length < RULES.neighbours;
  if (whole && container && doable && going && tasks.every((item) => item.over) && !work.length) {
    const option = self.status!.type === 'choice' && self.status!.options?.find((value) => DONE.includes(knownChoice(value) ?? ''));
    found.push({ kind: 'wrapped', about: self, n: tasks.length, field: self.status!.key, value: String(self.data[self.status!.key]), now: tasks.length,
      ...(option && { finish: option }), evidence: tasks.slice(0, INSIGHT_RULES.evidence).map((item) => ({ record: show(item) })) });
  }
  const silent = whole && doable && GOING.has(self.says ?? '') ? quiet(store, self, linked, around, today) : null;
  if (silent) found.push(silent);

  const rank = (item: Found) => INSIGHTS.indexOf(item.kind);
  return found.map((item, at) => ({ item, at })).sort((a, b) => rank(a.item) - rank(b.item) || Number(b.item.about.own) - Number(a.item.about.own) || a.at - b.at).map(({ item }): Insight => {
    const { about, extra, now: state, ...insight } = item;
    const key = `insight:${item.kind}:${about.id}${extra ? `:${extra}` : ''}`;
    return { ...insight, key, state: state === undefined ? key : `${key}@${state}`, record: about.own ? null : show(about) };
  });
}

/** A few of them: one for each linked record, the strongest, and no long list of the same thing. */
export function fewInsights(all: Insight[]) {
  const alike = new Map<string, number>();
  const named = new Set<string>();
  return all.filter(({ kind, record }) => {
    if (!record) return true;
    const n = alike.get(kind) ?? 0;
    if (named.has(record.id) || n >= INSIGHT_RULES.alike) return false;
    named.add(record.id);
    alike.set(kind, n + 1);
    return true;
  }).slice(0, INSIGHT_RULES.kept);
}

/** Current facts of one name that say different things. One that is not true yet contradicts nothing. */
function clashes(store: Store, about: Item, now: number): Found[] {
  const facts = new Facts(store, () => now).read(about.id).facts.filter((fact) => fact.state === 'current' && fact.standing === 'now');
  const seen = new Set<string>();
  return facts.flatMap((fact): Found[] => {
    const sides = [fact, ...facts.filter((other) => fact.disagrees.includes(other.id))];
    if (sides.length < 2 || sides.some(({ id }) => seen.has(id))) return [];
    for (const { id } of sides) seen.add(id);
    return [{
      kind: 'clash', about, n: sides.length, label: fact.label, ...(sides.find(({ field }) => field) && { field: sides.find(({ field }) => field)!.field! }), extra: short(sides.map(({ id }) => id)),
      evidence: sides.slice(0, INSIGHT_RULES.evidence).map((side): Evidence => {
        const [source] = side.sources;
        const from = source?.ref && (source.kind === 'record' || source.kind === 'file') ? store.links.describe(source.ref) : null;
        return { record: from, value: side.value, at: side.learnedAt, ...(source && { source: source.kind, ...(source.title && !from && { title: source.title }) }), ...(side.trueFrom && { from: side.trueFrom }) };
      }),
    }];
  });
}

/** A due date or status that a file, a model, a program or Lumen changed. What the person changed is no news to them, and neither is a value nobody but a program ever set. */
function changed(store: Store, about: Item, now: number, today: string): Found | null {
  const keys = [about.due?.key, about.status?.key].filter((key): key is string => Boolean(key));
  const since = now - INSIGHT_RULES.recent * DAY;
  if (!keys.length || about.data[REPEAT.key] || !store.db.query("SELECT 1 FROM record_versions WHERE record_id = ? AND ts >= ? AND deleted = 0 AND actor != 'user' AND kind != 'baseline' LIMIT 1").get(about.id, since)) return null;
  for (const entry of new RecordTimelines(store).written(about.id, since, now).entries) {
    const by = entry.author?.who;
    if (entry.kind !== 'changed' || !by || by === 'user') continue;
    const change = entry.changes.find(({ key, before, after }) => keys.includes(key) && before !== null && after !== null && about.data[key] === after);
    if (change) return !setByPerson(store, about.id, entry.id, change, now) ? null : {
      kind: 'changed', about, field: change.key, n: between(localDay(entry.ts), today), extra: String(entry.id),
      evidence: [{ record: about.own ? null : store.links.describe(about.id), at: entry.ts, from: String(change.before), to: String(change.after), by }],
    };
  }
  return null;
}

/** Whether the value before a change was put there by the person. Only then somebody else overruled them. */
function setByPerson(store: Store, id: string, version: number, { key, before }: { key: string; before: unknown }, now: number) {
  const made = new RecordTimelines(store).written(id, 0, now).entries.find((entry) => entry.id < version && entry.changes.some((change) => change.key === key && change.after === before));
  return made?.author?.who === 'user';
}

/** How long a status that waits for someone has been there without a break. */
function waiting(store: Store, about: Item, today: string): Found | null {
  const { status, says, date } = about;
  if (!status || !says || !WAITING.has(says) || (date && between(today, date) > INSIGHT_RULES.near)) return null;
  const rows = store.db.query(`SELECT id, ts, ${VALUE} AS value FROM record_versions WHERE record_id = ?1 AND deleted = 0 ORDER BY id DESC LIMIT ?3`)
    .all(about.id, status.key, INSIGHT_RULES.versions) as { id: number; ts: number; value: unknown }[];
  const end = rows.findIndex(({ value }) => typeof value !== 'string' || knownChoice(value) !== says);
  const first = rows[(end < 0 ? rows.length : end) - 1];
  if (!first) return null;
  const n = between(localDay(first.ts), today);
  // Without the version before it, it may have waited longer than Lumen can see.
  return n < INSIGHT_RULES.waiting ? null : { kind: 'waiting', about, n, field: status.key, value: String(about.data[status.key]), now: first.id,
    ...(end < 0 && Math.abs(first.ts - about.createdAt) > TOGETHER && { least: true }), evidence: [{ record: about.own ? null : store.links.describe(about.id), at: first.ts }] };
}

/** Open work, or an event to come, that moved to a later day again and again. A repeating task moves by itself, one day of trying things out counts once, and whoever moved it today knows. */
function putOff(store: Store, about: Item, today: string): Found | null {
  const { plan } = about;
  if (!plan) return null;
  const rows = store.db.query(`SELECT ts, ${VALUE} AS day, json_extract(data, '$.' || ?3) AS repeat FROM record_versions WHERE record_id = ?1 AND deleted = 0 ORDER BY id DESC LIMIT ?4`)
    .all(about.id, plan.key, REPEAT.key, INSIGHT_RULES.versions) as { ts: number; day: unknown; repeat: unknown }[];
  if (rows.some(({ repeat }) => repeat)) return null;
  const days = new Map<string, { ts: number; day: string }>();
  for (const { ts, day } of rows.reverse()) if (typeof day === 'string' && dayOf(day) !== null) days.set(localDay(ts), { ts, day });
  const steps = [...days.values()];
  const moves = steps.flatMap((step, at) => at && step.day > steps[at - 1]!.day ? [{ at: step.ts, from: steps[at - 1]!.day, to: step.day }] : []);
  const total = steps.length ? between(steps[0]!.day, plan.day) : 0;
  return moves.length < INSIGHT_RULES.moves || total <= 0 || localDay(moves.at(-1)!.at) === today ? null : { kind: 'moved', about, n: moves.length, days: total, date: plan.day, field: plan.key, now: moves.length,
    evidence: moves.slice(-INSIGHT_RULES.evidence).reverse().map((move) => ({ record: about.own ? null : store.links.describe(about.id), ...move })) };
}

/** Said to be going on, and nothing here or around it changed for long. What has a day ahead is planned, not forgotten. */
function quiet(store: Store, about: Item, linked: Item[], around: string[], today: string): Found | null {
  if ([about, ...linked].some(({ date, over }) => !over && date && date >= today)) return null;
  if (linked.some(({ collection, data }) => collection.id === EVENTS && (data[REPEAT.key] || String(data.start_date ?? '') >= today))) return null;
  const last = linked.reduce((newest, item) => item.updatedAt > newest.updatedAt ? item : newest, about);
  const { ts } = store.db.query('SELECT max(ts) AS ts FROM (SELECT max(ts) AS ts FROM link_versions WHERE source_id = ?1 UNION ALL SELECT max(ts) FROM link_versions WHERE target_id = ?1)').get(about.id) as { ts: number | null };
  // A link that came or went is a change as well, but it has no record of its own to show.
  const at = Math.max(last.updatedAt, ts ?? 0);
  const n = between(localDay(at), today);
  if (n < INSIGHT_RULES.quiet) return null;
  const versions = store.db.query(`SELECT max(id) AS id, ts FROM record_versions WHERE kind != 'baseline' AND record_id IN (SELECT value FROM json_each(?)) GROUP BY ts / ${DAY} ORDER BY ts DESC LIMIT 30`)
    .all(JSON.stringify([about.id, ...around])) as { id: number; ts: number }[];
  const gaps = versions.slice(1).map((version, index) => between(localDay(version.ts), localDay(versions[index]!.ts))).filter((gap) => gap > 0).sort((a, b) => a - b);
  // Without a rhythm before it, silence says nothing.
  if (gaps.length < INSIGHT_RULES.rhythm - 1) return null;
  const usual = gaps[Math.floor(gaps.length / 2)]!;
  if (n < usual * INSIGHT_RULES.calm) return null;
  return { kind: 'quiet', about, n, field: about.status!.key, value: String(about.data[about.status!.key]), days: usual, now: versions[0]?.id ?? 0,
    evidence: [{ record: last.own || at > last.updatedAt ? null : store.links.describe(last.id), at }] };
}
