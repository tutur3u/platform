import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import { plainText } from '../domain/plain-text';
import { content, fold } from '../domain/words';
import { redactStoredText } from '../secrets/redact';
import { openWork } from './open-work';
import type { Brief, BriefPoint, BriefView } from './types';

const BRIEF = 'mind.brief';
/** Longest parts of a summary. What is longer goes as a whole: only the model knows where its sentences end, so nothing is ever cut at a dot or inside a sentence. */
export const MOST = { lead: 320, topic: 60, text: 180, points: 5, question: 120, questions: 3, step: 160, steps: 5, away: 20 } as const;
/** Points of the summary before it that may stay when a model leaves them out. */
const KEPT = 3;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Summaries of versions before this one could be cut at a dot, and older ones in the middle of a sentence. They have another number or none. */
export const FORM = 2;
/** Versions before there were points cut a step at this length. */
const CUT = 200;

/** What is saved, also when an older version wrote it. */
export const savedBrief = (store: Store) => JSON.parse(store.getSetting(BRIEF) ?? 'null') as Brief | null;
/** The summary as this version writes it. One of an older version is not shown and not sent, but written again. */
export function readBrief(store: Store): Brief | null {
  const brief = savedBrief(store);
  return brief?.form === FORM ? brief : null;
}
/** The steps of an older summary stay on Home until there is a new one. */
export const olderSteps = (store: Store) => savedBrief(store)?.steps?.filter(({ length }) => length !== CUT) ?? [];

export const saveBrief = (store: Store, brief: Brief | null) => store.setSetting(BRIEF, brief && JSON.stringify(brief));

const listed = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
/** One line without Markdown signs, or nothing when it is missing or too long. */
function line(value: unknown, most: number) {
  const text = typeof value === 'string' ? plainText(redactStoredText(value)) : '';
  return text.length <= most ? text : '';
}

/**
 * What of a reply can be shown, or null when it says too little to take the place of the summary before it.
 * `records` are the ones that were sent, in the order of their numbers. A point can lead to no other.
 * `keep` are points of the summary before it whose record is as it was. Up to three stay, unless the reply has one about the same or says that it is over.
 */
export function checkBrief(reply: unknown, records: string[], input: { away: string[]; keep?: BriefPoint[]; had?: boolean }) {
  if (typeof reply !== 'object' || reply === null) return null;
  const { summary, points: given, over, questions, steps } = reply as Record<string, unknown>;
  const lead = line(summary, MOST.lead);
  const written = listed(given).flatMap((value): BriefPoint[] => {
    const { topic, text, n } = (value ?? {}) as Record<string, unknown>;
    const point = { topic: line(topic, MOST.topic).replace(/\s*:$/, ''), text: line(text, MOST.text) };
    const record = records[Number(n) - 1];
    return point.topic && point.text ? [{ ...point, ...(record && { record }) }] : [];
  }).slice(0, MOST.points);
  // An empty list is an answer: the last thing may be done. One without a single usable point is not, and neither is none at all where there were points.
  if (Array.isArray(given) ? given.length > 0 && !written.length : input.had) return null;
  // A sentence that is far too long is left out, and its points say it without one.
  if (!lead && !(written.length && typeof summary === 'string' && summary.trim())) return null;
  // Without a word on what is over, an old point could say what a new record has settled. Then none stays.
  const settled = Array.isArray(over) ? over.map((n) => records[Number(n) - 1]) : null;
  const about = (old: BriefPoint, { topic, record }: BriefPoint) => record === old.record || same(topic, old.topic);
  const keep = input.keep ?? [];
  const old = keep.filter((point) => settled && !settled.includes(point.record) && !written.some((other) => about(point, other))).slice(0, KEPT);
  // What only the new records brought makes room from its end, but two of those stay.
  const fresh = written.filter((point) => !keep.some((other) => about(other, point))).slice(2);
  const spare = fresh.slice(Math.max(0, fresh.length - Math.max(0, written.length + old.length - MOST.points)));
  const points = [...written.filter((point) => !spare.includes(point)), ...old].slice(0, MOST.points);
  const lines = (value: unknown, most: number, count: number) => listed(value).map((item) => line(item, most)).filter(Boolean).slice(0, count);
  return {
    lead, points, text: [...(lead ? [lead] : []), ...points.map(({ topic, text }) => `${topic}: ${text}`)].join('\n'),
    questions: lines(questions, MOST.question, MOST.questions).filter((text) => !input.away.some((other) => same(other, text))),
    steps: lines(steps, MOST.step, MOST.steps),
  };
}

/** Questions the person put away and did not bring back. They stay with the summary and go with it. */
export const awayFrom = (brief: Brief | null, dismissed: (question: string) => boolean) =>
  [...new Set([...brief?.away ?? [], ...brief?.questions ?? []])].filter(dismissed).slice(-MOST.away);

/** Which records are deleted. A hash of them, so that no clock decides what was deleted since. */
export const goneNow = (store: Store) => createHash('sha256').update((store.db.query('SELECT id FROM records WHERE deleted = 1 ORDER BY id').all() as { id: string }[]).map(({ id }) => id).join()).digest('hex').slice(0, 32);
/**
 * Whether a summary may hold words of a record that was deleted since its model began.
 * An older version repeated its own text from pass to pass, so any deletion, however long ago, may still be in there.
 */
export const staleBrief = (store: Store, brief: Brief) => brief.gone ? brief.gone !== goneNow(store)
  : store.db.query('SELECT 1 FROM records WHERE deleted = 1 LIMIT 1').get() !== null;

/** The day of a record as it is now: when open work is due, or when an event starts. */
export function dayOf(store: Store) {
  const work = new Map(openWork(store).map(({ id, date }) => [id, date]));
  return (id: string) => {
    const due = work.get(id);
    if (due) return { date: due, due: true };
    const { collectionId, data } = store.getRecord(id);
    return collectionId === 'default-events' && !data.repeat && typeof data.start_date === 'string' && data.start_date ? { date: data.start_date, due: false } : undefined;
  };
}

/** The record a suggested step is about: the one whose whole topic, or whole title, stands in it. Nothing when there is none or more than one. */
export function subjects(store: Store, brief: Brief) {
  const known = (brief.points ?? []).flatMap(({ topic, record: id }) => {
    const record = id ? store.links.describe(id) : null;
    return record ? [{ record, names: [topic, record.title].map((name) => fold(name)).filter((words) => words.some(content)) }] : [];
  });
  return (step: string) => {
    const said = new Set(fold(step));
    const found = known.filter(({ names }) => names.some((words) => words.every((word) => said.has(word)))).map(({ record }) => record);
    return found.every(({ id }) => id === found[0]!.id) ? found[0] : undefined;
  };
}

/** How Home shows a summary. */
export function briefView(store: Store, brief: Brief, dismissed: (question: string) => boolean): BriefView {
  const day = dayOf(store);
  return {
    lead: brief.lead ?? '', questions: brief.questions.filter((question) => !dismissed(question)).slice(0, MOST.questions), model: brief.model, ts: brief.ts,
    points: (brief.points ?? []).flatMap(({ record: id, topic, text }) => {
      const record = id ? store.links.describe(id) : null;
      // A point about a record that was deleted since says nothing that matters now. It is back when the record is.
      if (id && !record) return [];
      const when = record && day(record.id);
      return [{ topic, text, record, ...(when && { day: when }) }];
    }),
  };
}
