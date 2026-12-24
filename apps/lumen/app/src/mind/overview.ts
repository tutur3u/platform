import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import type { RecordData } from '../domain/fields';
import { BIRTHDAY, birthdayField, birthdayOf, nextBirthday } from '../domain/birthday';
import { REPEAT } from '../domain/repeat';
import { localDay, RULES } from '../guidance/facts';
import { GuidanceMemory } from '../guidance/memory';
import { hasData, START_SKIPPED } from '../guide/start';
import { comingUp } from '../guidance/repeats';
import type { Report } from '../review/types';
import { briefView, olderSteps, subjects } from './brief';
import { connectedIds, flows, linkTotals } from './connections';
import { openWork, workDays } from './open-work';
import { Profiles } from './profile';
import { UNNEEDED_ROW } from './not-needed';
import { IS_CUT } from './read-share';
import { overlap, phrases, plainWords, termSet } from './terms';
import { ORGANIZATIONS } from '../profile/types';
import { type Brief, type HomeNumbers, type NextStep, type Overview, type ProfileKind, PROFILES, type Source, type StepKind, type Theme } from './types';
import { whileUnchanged } from './unchanged';

const DAY = 86_400_000;
/** Late and close work named among the steps. Close work fills up what late work leaves. The rest is one number away. */
const DATED = 4;
const LATE = 5;
/** Steps on Home. */
const STEPS = 10;
/** How far a step moves up when it is about the person's goals. */
const GOALS = 15;
/** A longer goal is not named beside a step. */
const GOAL = 90;
const TITLE = `json_extract(r.data, '$.' || json_extract(c.fields, '$[0].key'))`;

const dismissedKey = 'mind.dismissed';
/** The key of a goal, a suggested step or a question holds its words, so only a hash of those is kept. */
function sealed(key: string) {
  const [, kind, text] = /^(suggested|question|goal:(?:me|organization)):([\s\S]*)$/.exec(key) ?? [];
  if (!kind || /^#[0-9a-f]{32}$/.test(text!)) return key;
  return `${kind}:#${createHash('sha256').update(text!).digest('hex').slice(0, 32)}`;
}
const dismissedSteps = (store: Store) => new Set((JSON.parse(store.getSetting(dismissedKey) ?? '[]') as string[]).map(sealed));
const saveDismissed = (store: Store, keys: Iterable<string>) => {
  const kept = [...keys].slice(-1_000);
  store.setSetting(dismissedKey, kept.length ? JSON.stringify(kept) : null);
};

/** Whether a question of the summary was put away. */
export function questionDismissed(store: Store) {
  const dismissed = dismissedSteps(store);
  return (question: string) => dismissed.has(sealed(`question:${question}`));
}

export function dismissStep(store: Store, key: string, back: boolean) {
  const keys = dismissedSteps(store);
  if (back) keys.delete(sealed(key));
  else keys.add(sealed(key));
  saveDismissed(store, keys);
}

/** Versions before this kept the words themselves. */
export function sealDismissed(store: Store) {
  const saved = store.getSetting(dismissedKey);
  if (!saved) return;
  try {
    const keys = JSON.parse(saved) as string[];
    if (!Array.isArray(keys) || keys.some((key) => typeof key !== 'string')) throw new TypeError();
    if (keys.some((key) => sealed(key) !== key)) saveDismissed(store, dismissedSteps(store));
  } catch {
    // Damaged. Steps that were dismissed show again, which is better than not starting.
    store.setSetting(dismissedKey, null);
  }
}

/** Drops what was dismissed from a summary that goes, or from a profile that goes. */
export function forgetDismissed(store: Store, gone: { suggested: boolean; profile?: ProfileKind }) {
  if (!store.getSetting(dismissedKey)) return;
  saveDismissed(store, [...dismissedSteps(store)].filter((key) => !(gone.suggested && /^(?:suggested|question):/.test(key))
    && !(gone.profile && key.startsWith(`goal:${gone.profile}:`))));
}

export function totals(store: Store) {
  const one = (sql: string) => (store.db.query(sql).get() as { n: number }).n;
  return {
    ...linkTotals(store),
    datasets: one('SELECT count(*) AS n FROM collections WHERE deleted = 0'),
    files: one("SELECT count(*) AS n FROM mind_files WHERE state = 'done'"),
  };
}

/** How much of the workspace Lumen has read and connected. Each part is a plain share, so it can be explained. */
export function understanding(store: Store, profile: number, count = totals(store)) {
  const files = store.db.query(`SELECT count(*) AS n, coalesce(sum(state = 'done' AND NOT ${IS_CUT}), 0) AS done
    FROM mind_files WHERE state != 'missing' AND NOT ${UNNEEDED_ROW}`).get() as { n: number; done: number };
  const text = store.db.query(`SELECT count(*) AS n FROM records r WHERE deleted = 0 AND synthetic = 0 AND length(data) > 60`).get() as { n: number };
  const parts = [
    { key: 'connected' as const, value: count.records ? Math.round(count.linked / count.records * 100) : 0, weight: 4 },
    { key: 'read' as const, value: count.records ? Math.round(Math.min(1, text.n / count.records) * 100) : 0, weight: 2 },
    { key: 'profile' as const, value: profile, weight: 2 },
    ...(files.n ? [{ key: 'sources' as const, value: Math.round(files.done / files.n * 100), weight: 2 }] : []),
  ];
  const value = Math.round(parts.reduce((sum, part) => sum + part.value * part.weight, 0) / parts.reduce((sum, part) => sum + part.weight, 0));
  return { value, parts: parts.map(({ key, value: share }) => ({ key, value: share })) };
}

const themes = (store: Store) => whileUnchanged(store, 'themes', () => readThemes(store));
function readThemes(store: Store): Theme[] {
  const rows = store.db.query(`
    SELECT r.id, r.data, ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id
    WHERE r.deleted = 0 AND c.deleted = 0 AND r.synthetic = 0 AND r.collection_id NOT IN (?, ?) ORDER BY r.updated_at DESC LIMIT 1500`)
    .all(PROFILES, ORGANIZATIONS) as { id: string; data: string; title: unknown }[];
  const found = new Map<string, { label: string; ids: string[]; titles: number; }>();
  for (const row of rows) {
    const text = Object.entries(JSON.parse(row.data) as RecordData).filter(([key, value]) => typeof value === 'string' && key !== REPEAT.key && key !== BIRTHDAY.key).map(([, value]) => value).join('\n').slice(0, 3_000);
    const inTitle = new Set(phrases(String(row.title ?? '')).keys());
    for (const [key, { label }] of phrases(text)) {
      const theme = found.get(key) ?? { label, ids: [], titles: 0 };
      found.set(key, theme);
      theme.ids.push(row.id);
      if (inTitle.has(key)) theme.titles += 1;
    }
  }
  const strength = (theme: { label: string; ids: string[]; titles: number }) =>
    (theme.ids.length + theme.titles * 2) * Math.log(1 + rows.length / theme.ids.length) * (theme.label.includes(' ') ? 1.8 : 1);
  const ranked = [...found.values()].filter((theme) => theme.ids.length > 1 && (rows.length < 10 || theme.ids.length < rows.length * 0.7))
    .sort((a, b) => strength(b) - strength(a) || a.label.localeCompare(b.label));
  const kept: typeof ranked = [];
  for (const theme of ranked) {
    const words = theme.label.toLowerCase().split(' ');
    if (kept.some((other) => other.label.toLowerCase().split(' ').some((word) => words.includes(word)))) continue;
    kept.push(theme);
    if (kept.length === 12) break;
  }
  return kept.map((theme) => ({ label: theme.label, count: theme.ids.length }));
}

/** The numbers on Home, over the same records Explorer lists. */
export function homeNumbers(store: Store, now: number): HomeNumbers {
  const { yesterday, today, until } = workDays(now);
  const since = localDay(now - 6 * DAY);
  const rows = store.db.query('SELECT r.id, r.updated_at AS at FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.deleted = 0 AND c.deleted = 0').all() as { id: string; at: number }[];
  const connected = connectedIds(store);
  const work = openWork(store);
  return {
    records: rows.length, since, yesterday, today, until,
    changed: rows.filter(({ at }) => localDay(at) >= since).length,
    overdue: work.filter(({ date }) => date < today).length,
    soon: work.filter(({ date }) => date >= today && date <= until).length,
    alone: rows.filter(({ id }) => !connected.has(id)).length,
  };
}

/** Contacts whose birthday is close, the nearest first. */
function birthdays(store: Store, today: string) {
  const contacts = store.listCollections().find(({ id }) => id === 'default-contacts');
  const field = contacts && birthdayField(contacts.fields);
  if (!field) return [];
  const rows = store.db.query(`SELECT id, json_extract(data, '$.${contacts.fields[0]!.key}') AS title, json_extract(data, '$.${field.key}') AS value
    FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0 AND value != ''`).all(contacts.id) as { id: string; title: string | null; value: string }[];
  return rows.flatMap(({ id, title, value }) => {
    const birthday = birthdayOf(value);
    const next = birthday && nextBirthday(birthday, today);
    return next && next.days <= RULES.soon ? [{ id, title: title ?? '', value, date: next.date, days: next.days }] : [];
  }).sort((a, b) => a.days - b.days).slice(0, 3);
}

function recent(store: Store) {
  return (store.db.query(`SELECT r.id, r.updated_at AS updatedAt FROM records r JOIN collections c ON c.id = r.collection_id
    WHERE r.deleted = 0 AND c.deleted = 0 ORDER BY r.updated_at DESC, r.id LIMIT 6`).all() as { id: string; updatedAt: number }[])
    .flatMap(({ id, updatedAt }) => { const record = store.links.describe(id); return record ? [{ ...record, updatedAt }] : []; });
}

export function nextSteps(store: Store, input: { profiles: Profiles; review: Report; sources: Source[]; brief: Brief | null; now: number; numbers: HomeNumbers }): NextStep[] {
  const { profiles, review, sources, brief } = input;
  const steps: NextStep[] = [];
  const interests = termSet(profiles.words());
  const goals = profiles.goals().map(({ goal }) => ({ goal, terms: termSet(goal) }));
  /** The goal a title is clearly about. One word in common can be chance, so it takes two. */
  const goalOf = (title: string) => goals.map(({ goal, terms }) => ({ goal, n: overlap(terms, title) })).filter(({ goal, n }) => n > 1 && goal.length <= GOAL).sort((a, b) => b.n - a.n)[0]?.goal;
  const dismissed = dismissedSteps(store);
  const add = (kind: StepKind, id: string, title: string, score: number, extra: Pick<Partial<NextStep>, 'count' | 'date' | 'fact' | 'source' | 'about'> & { recordId?: string } = {}) => {
    const raised = interests.size > 0 && Boolean(title) && overlap(interests, title) > 0;
    const goal = kind === 'goal' ? undefined : goalOf(title);
    steps.push({ key: `${kind}:${id}`, kind, title, count: extra.count ?? 1, record: extra.recordId ? store.links.describe(extra.recordId) : null, score: score + (raised ? GOALS : 0), ...(goal && { goal }), ...(extra.about && { about: extra.about }), ...(extra.date && { date: extra.date }), ...(extra.fact && { fact: extra.fact }), ...(extra.source && { source: extra.source }) });
  };
  const complete = profiles.complete();
  if (complete < 60) add('profile', complete ? 'more' : 'start', '', complete ? 62 : 95);
  // An answer given on the record itself counts here as well.
  const memory = new GuidanceMemory(store);
  const answered = (recordId: string, key: string) => memory.read(recordId).answers.some((answer) => answer.key === key);
  const { today, until } = workDays(input.now);
  const dated = openWork(store).filter(({ date }) => date <= until).map((work) => {
    const kind = work.date < today ? 'overdue' as const : 'soon' as const;
    const score = (kind === 'overdue' ? 80 : 66) + (work.high ? 8 : 0);
    return { ...work, kind, score, rank: score + (interests.size && overlap(interests, work.title) > 0 ? GOALS : 0) };
  }).sort((a, b) => b.rank - a.rank);
  const shown = { overdue: 0, soon: 0 };
  for (const { id, title, date, field, task, kind, score } of dated) {
    if (kind === 'overdue' ? shown.overdue === LATE : shown.overdue + shown.soon >= DATED) continue;
    if (answered(id, `${kind}:${id}:${date}`) || dismissed.has(`${kind}:${id}`)) continue;
    add(kind, `${id}:${date}`, title, score, { recordId: id, fact: { key: `${kind}:${id}:${date}`, date, field, task } });
    shown[kind] += 1;
  }
  for (const { id, title, value, date } of birthdays(store, today)) {
    const key = `birthday:${date}`;
    if (!answered(id, key)) add('birthday', `${id}:${date}`, title, 70, { recordId: id, fact: { key, date, field: '', task: false, value } });
  }
  // Birthdays are above, with the actions of their record.
  for (const item of comingUp(store, today, 7).filter((entry) => entry.kind === 'event' && !store.getRecord(entry.id).synthetic).slice(0, 3)) {
    add('repeat', `${item.id}:${item.day}`, item.title, 52, { recordId: item.id, date: item.day });
  }
  for (const { kind, goal } of profiles.goals()) {
    // A goal is covered when some other record talks about it, also when a step above names it.
    const words = plainWords(goal);
    if (words.length < 2 || steps.some((step) => step.goal === goal)) continue;
    const covered = store.db.query(`SELECT count(*) AS n FROM records WHERE deleted = 0 AND synthetic = 0 AND collection_id NOT IN (?, ?)
      AND ${words.slice(0, 2).map(() => 'instr(lower(data), ?)').join(' AND ')}`).get(PROFILES, ORGANIZATIONS, ...words.slice(0, 2)) as { n: number };
    if (!covered.n) add('goal', `${kind}:${goal.slice(0, 80)}`, goal, 60);
  }
  if (!sources.length) add('source', 'first', '', 74);
  const failed = sources.reduce((sum, source) => sum + source.files.failed, 0);
  const unread = sources.filter((source) => source.error && source.error !== 'mind_truncated');
  const broken = unread.length;
  if (failed + broken) add('failed', `${failed}:${broken}`, '', 58, { count: failed + broken, source: (unread[0] ?? sources.find((source) => source.files.failed))!.id });
  const open = (kind: 'connect' | 'duplicate') => review.items.filter((item) => item.kind === kind);
  const connect = open('connect');
  if (connect.length) add('links', String(connect.length), '', 56, { count: connect.length });
  const duplicate = open('duplicate');
  if (duplicate.length) add('duplicates', String(duplicate.length), duplicate[0]!.left.title, 44, { count: duplicate.length });
  const waiting = store.db.query(`SELECT s.record_id AS id, count(*) AS n FROM facts s JOIN facts f ON f.id = s.replaces AND f.state = 'current'
    JOIN records r ON r.id = s.record_id AND r.deleted = 0 WHERE s.state = 'suggested' GROUP BY s.record_id ORDER BY max(s.rowid) DESC LIMIT 5`).all() as { id: string; n: number }[];
  for (const { id, n } of waiting) add('facts', `${id}:${n}`, store.links.describe(id)?.title ?? '', 70, { count: n, recordId: id });
  const { records, alone } = input.numbers;
  if (records > 8 && alone > records / 2) add('unlinked', String(alone), '', 36, { count: alone });
  const subject = brief && subjects(store, brief);
  for (const step of brief?.steps ?? olderSteps(store)) add('suggested', step.slice(0, 120), step, 64, { about: subject?.(step) });
  // Steps of one kind and weight stand by their day, so the longest overdue comes first.
  const day = (step: NextStep) => step.fact?.date ?? step.date ?? '';
  return steps.filter((step) => !dismissed.has(sealed(step.key))).sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || day(a).localeCompare(day(b)) || a.key.localeCompare(b.key)).slice(0, STEPS);
}

export function overview(store: Store, input: { review: Report; sources: Source[]; brief: Brief | null; now: number }): Overview {
  const profiles = new Profiles(store);
  const complete = profiles.complete();
  const numbers = homeNumbers(store, input.now);
  return {
    start: !store.getSetting(START_SKIPPED) && !input.sources.length && !hasData(store, true),
    profile: { name: String(profiles.get('me').name ?? '').replace(/^Me$/, ''), complete },
    totals: totals(store), themes: themes(store), flows: flows(store),
    steps: nextSteps(store, { ...input, profiles, numbers }), brief: input.brief && briefView(store, input.brief, questionDismissed(store)), numbers, recent: recent(store),
  };
}
