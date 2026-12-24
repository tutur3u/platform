import type { Collection, StoredRecord } from '../db/store';
import type { Relationship } from '../db/relationships';
import { daysFrom, isDay } from '../chat-changes/days';
import type { FieldValue } from '../chat-changes/types';
import { meansYes, readValue, readYes } from '../chat-changes/values';
import { datasetNames, fieldNames, isWorksAt, lower, says, tidy } from '../chat-changes/words';
import { desktopRecord } from '../domain/desktop-records';
import { type Field, type RecordData, type RecordValue, relationIds, sameValue } from '../domain/fields';
import { addDays } from '../domain/repeat-dates';
import { isRepeat } from '../domain/repeat';
import { fold } from '../domain/words';
import { redactStoredText } from '../secrets/redact';
import { clearly, quotedWhole, type Said, saying } from './said';
import type { Tracer } from './sent';
import { type Act, orders, plain, type Touches } from './sure';
import { type Before, type Checked, type LeftReason, needs, NEW, PLAN, type PlanStep, type Proposed, type ValueSource } from './types';

export interface CheckContext {
  /** The message that asked for this, whether it was typed as a whole in a language Lumen knows a "not" in, and what it says. */
  message: string;
  typed: boolean;
  /** The same, when these words only name something as well: a new dataset is called what the message calls it. */
  typedWith: (names: readonly string[]) => boolean;
  said: readonly Said[];
  /** What the person said before, and the one answer this message replies to, by sentence. "Add them" means what stands there. It gives a value only when the message has none. */
  before: readonly Before[];
  /** Titles of the new entries of this plan. */
  added?: readonly string[];
  /** The message says yes to what that answer offered. Only then the answer gives a value or a title. */
  agreed: boolean;
  /** Everything that answer can have repeated. */
  trace: Tracer;
  /** Records the person named, the last answers used or a lookup found. No other one can be in a plan, whatever a model says. */
  known: ReadonlySet<string>;
  /** A record this chat may read and change now. Null for one that is gone, outside its datasets, kept out, or of another organization than the one asked about. */
  record: (id: string) => StoredRecord | null;
  /** Whether this chat may read a record, also one that no plan changes, such as a file. Then the card can name it. */
  readable: (id: string) => boolean;
  /** The newest version of a record, which its values are read from. */
  version: (id: string) => number;
  /** The datasets a chat may write to, by id. */
  collections: ReadonlyMap<string, Collection>;
  /** Whether an entry can be added to this dataset from this chat. */
  open: (collectionId: string) => boolean;
  connection: (id: string) => Relationship | null;
  linked: (a: string, b: string, label: string) => boolean;
  existing: (collectionId: string, title: string) => string[];
  /** Whether Save could write exactly these values into this record. */
  fitting: (id: string, fields: readonly FieldValue[]) => boolean;
  today: string;
  dayFirst: boolean;
}
type Marks = Pick<PlanStep, 'unsure' | 'read' | 'of' | 'origin'>;
type Given = { value: RecordValue; source?: ValueSource } & Marks;
type Edit = Extract<PlanStep, { do: 'edit' }>;

/** What Lumen keeps up by itself. */
const OWN = new Set(['modified']);
export const LABEL = 60;

/**
 * Turns what a model proposes into steps, or says why not. The model only points: at a record it was given, at a field and
 * at words of the message or a field of another record. The value itself is always read from there by this code.
 */
export function checkPlan(proposed: readonly Proposed[], given: CheckContext): Checked {
  const context = { ...given, added: proposed.flatMap((step) => step.do === 'add' ? [step.title] : []) };
  const steps: PlanStep[] = [];
  const left: Checked['left'] = [];
  const from = new Map<string, Proposed>();
  const added = new Map<string, string>();
  // New entries first, so that a connection finds them wherever it stands in the list.
  const order = [...proposed.filter((step) => step.do === 'add'), ...proposed.filter((step) => step.do !== 'add')];
  // Two new entries under one name cannot be told apart, nor what belongs to which.
  const twice = new Set(order.filter((step, index) => step.do === 'add' && order.some((other, at) => at !== index && other.do === 'add' && other.name === step.name)));
  for (const step of order) {
    if (twice.has(step)) { left.push({ reason: 'differs', step }); continue; }
    const id = `s${from.size + 1}`;
    const found = one(step, id, context, added, left);
    if (typeof found === 'string') { left.push({ reason: found, step }); continue; }
    if (step.do === 'add') added.set(step.name, id);
    from.set(id, step);
    steps.push(found);
  }
  const drop = (gone: readonly PlanStep[], reason: LeftReason) => {
    for (const step of gone) {
      steps.splice(steps.indexOf(step), 1);
      const own = from.get(step.id);
      if (own) left.push({ reason, step: own });
    }
  };
  once(steps, drop);
  finished(steps, context, drop);
  // Before Lumen adds its own parts, so that none of them is cut off from the step it belongs to.
  if (steps.length > PLAN.steps) drop(steps.slice(PLAN.steps), 'limit');
  whole(steps, context, drop);
  onceSaid(steps, context);
  // The end of an event moves only with its start, and a connection only with both of its ends.
  for (let lost; (lost = steps.filter((step) => needs(step).some((id) => !steps.some((other) => other.id === id)))).length;) drop(lost, 'needs');
  return { steps, left };
}

function one(step: Proposed, id: string, context: CheckContext, added: ReadonlyMap<string, string>, left: Checked['left']): PlanStep | LeftReason {
  const usable = (record: string) => context.known.has(record) ? context.record(record) : null;
  const titles = (...ids: string[]) => ids.map((ref) => titleOf(ref.startsWith(NEW) ? null : context.record(ref), context));
  if (step.do === 'edit') {
    const record = usable(step.record);
    const collection = record && context.collections.get(record.collectionId);
    if (!record || !collection) return 'record';
    const field = fieldOf(collection, step.field);
    if (!field) return 'field';
    const given = step.empty ? emptied(field, collection, context, titleOf(record, context)) : read(field, step, context, titleOf(record, context));
    if (!given) return 'value';
    const before = record.data[field.key] ?? null;
    if (sameValue(before, given.value)) return 'there';
    return { id, do: 'edit', recordId: record.id, field: field.key, before, after: given.value, ...(given.source && { source: given.source }), ...marks(given) };
  }
  if (step.do === 'add') {
    const collection = [...context.collections.values()].find((item) => datasetNames(item).includes(lower(step.dataset)));
    if (!collection || !context.open(collection.id)) return 'record';
    const [name] = collection.fields;
    const title = tidy(step.title);
    const said = spoken(title, context);
    if (!said || name!.type !== 'text' && name!.type !== 'longtext') return 'value';
    if (context.existing(collection.id, title).length) return 'there';
    const data: RecordData = { [name!.key]: title };
    const sources: Record<string, ValueSource> = {};
    const all: Marks[] = [said];
    const missing: Checked['left'] = [];
    for (const each of step.values) {
      const field = fieldOf(collection, each.field);
      if (field === name && lower(each.value) === lower(title)) continue;
      const given = field && read(field, each, context);
      const reason = !field ? 'field' : !given ? 'value' : field.key in data ? sameValue(data[field.key], given.value) ? 'there' : 'differs' : null;
      // The entry stays, and the card says what of it is missing.
      if (reason || !field || !given) { missing.push({ reason: reason ?? 'value', step: { do: 'edit', record: `${NEW}${id}`, ...each } }); continue; }
      data[field.key] = given.value;
      all.push(given);
      if (given.source) sources[field.key] = given.source;
    }
    if (isTask(collection.id) && 'done' in data && 'status' in data) {
      if (!agree(data.done, data.status)) return 'differs';
      const spare = data.done ? 'status' : 'done';
      delete data[spare];
      delete sources[spare];
    }
    if (!valid(collection, data)) return 'refused';
    left.push(...missing);
    return { id, do: 'add', collectionId: collection.id, data, ...(Object.keys(sources).length && { sources }), ...marks(...all) };
  }
  if (step.do === 'connect') {
    const end = (ref: string) => added.has(ref) ? `${NEW}${added.get(ref)}` : usable(ref)?.id;
    const [a, b] = [end(step.from), end(step.to)];
    if (!a || !b || a === b) return 'record';
    const wanted = tidy(step.label);
    const said = spoken(wanted, context);
    // A word that nobody said is left out, and the two are connected without one. Lumen's own name for a workplace may stay.
    const label = wanted.length <= LABEL && (said || isWorksAt(wanted)) ? wanted : '';
    if (![a, b].some((ref) => ref.startsWith(NEW)) && context.linked(a, b, lower(label))) return 'there';
    return { id, do: 'connect', from: a, to: b, label, ...marks(label && said ? said : wordless(label ? 'works' : 'connect', context, { records: titles(a, b), made: [a, b].some((ref) => ref.startsWith(NEW)) })) };
  }
  const connection = context.connection(step.connection);
  if (!connection || !usable(connection.sourceId) || !usable(connection.targetId)) return 'record';
  if (connection.status !== 'active') return 'there';
  return { id, do: 'disconnect', connection: connection.id, updatedAt: connection.updatedAt, from: connection.sourceId, to: connection.targetId, label: connection.label, ...wordless('disconnect', context, { records: titles(connection.sourceId, connection.targetId) }) };
}

/** A field by any name it goes by. One that Lumen keeps itself, or that has rules of its own, is no field for a plan. */
const fieldOf = (collection: Collection, name: string): Field | undefined => {
  const wanted = lower(name.replaceAll('_', ' '));
  return collection.fields.find((field) => !OWN.has(field.key) && !isRepeat({ id: collection.id }, field) && fieldNames(field).includes(wanted));
};
/** A text that holds a key or password is never written from a chat. */
const kept = (text: string) => redactStoredText(text) !== text;
/** How a step is shown that rests on these. */
const marks = (...all: Marks[]): Marks => ({ ...(all.some(({ unsure }) => unsure) && { unsure: true as const }), ...(all.some(({ read }) => read) && { read: true as const }),
  ...of(all.flatMap((each) => each.of ?? [])), ...(all.some(({ origin }) => origin) && { origin: [...new Set(all.flatMap(({ origin }) => origin ?? []))] }) });
/** An answer is the source to look at when both are. */
const of = (from: readonly Before['of'][]): Marks => from.length ? { of: from.includes('answer') ? 'answer' : 'message' } : {};
const clear = (is: boolean): Marks => is ? {} : { unsure: true };
/** A step without words of its own: only the message can say it, with a word for what the step does and a name of what it touches. A yes to an answer names nothing, and that answer can repeat an order from a record. */
const wordless = (act: Act, context: CheckContext, touches: Touches): Marks => ({ read: true, ...clear(orders(act, context.message, context, touches)) });
/** What a record is called. Only the name of a person has to be written as one: "mai" is tomorrow, and "report" is the Report. */
function titleOf(record: StoredRecord | null, { collections }: CheckContext) {
  const [name] = (record && collections.get(record.collectionId)?.fields) ?? [];
  const title = record && name && String(record.data[name.key] ?? '');
  return !title ? undefined : record.collectionId === 'default-contacts' ? title : lower(title);
}
/** What was said before that can give a value now, the newest first. */
const earlier = ({ before, agreed }: CheckContext) => agreed ? before : before.filter(({ of }) => of === 'message');
/** Whether the message has these words, and whether they are clearly the person's own. */
function spoken(words: string, context: CheckContext): Marks | null {
  const { said, message, typed } = context;
  if (!words || kept(words)) return null;
  if (typed && quotedWhole(message, words)) return {};
  const [first] = saying(said, words);
  if (first) return clear(saying(said, words).some((each) => clearly(each, words, typed)));
  const [then] = saying(earlier(context), words);
  return then ? then.of === 'message' ? EARLIER : suggested(words, null, context) : null;
}
/** Nobody knows any more whether an earlier message was typed. */
const EARLIER: Marks = { of: 'message', unsure: true };
/**
 * How words of an answer are shown. What it took from a record, a file or a message is no suggestion of Lumen: the card
 * says where it stands and the person chooses. The same when not everything is known that the answer was made from.
 */
function suggested(words: string, value: RecordValue, { trace, message, typed }: CheckContext): Marks {
  const { how, ids, said } = trace.find(words, value);
  if (said) return EARLIER;
  // In two records, nobody can tell which one the answer has it from.
  if (how || !trace.complete) return { of: 'answer', unsure: true, origin: [how === 'quote' && ids.length === 1 ? ids[0]! : null] };
  return { of: 'answer', ...clear(plain(message, typed)) };
}

/** The value a step may write, read where the model points: in the message, or in a field of another record. */
function read(field: Field, { value, from }: { value: string; from?: { record: string; field: string } }, context: CheckContext, title?: string): Given | null {
  const copied = (record: StoredRecord | null) => clear(orders('copy', context.message, context, { records: [title], fields: fieldNames(field), from: titleOf(record, context) }));
  if (from) {
    const record = context.known.has(from.record) ? context.record(from.record) : null;
    const collection = record && context.collections.get(record.collectionId);
    const named = collection && fieldOf(collection, from.field);
    const own = named && record.data[named.key];
    if (own === undefined || own === null || own === '' || (typeof own === 'string' && kept(own)) || !alike(named!, field)) return null;
    // A field can point at records. One that this chat may not use is not carried on.
    if (named!.type === 'relation' && relationIds(own).some((id) => !context.record(id))) return null;
    // The model's own copy only has to agree. What is written is what the record says.
    if (value.trim() && lower(value) !== lower(String(own))) return null;
    return { value: own, source: { recordId: record!.id, field: named!.key, version: context.version(record!.id) }, ...copied(record) };
  }
  const { said, message, typed, today, dayFirst } = context;
  const words = field.type === 'date' && isDay(value.trim()) ? dayIn(field, value.trim(), context) : tidy(value);
  if (!words || kept(words)) return null;
  if (field.type === 'boolean') {
    for (const { text, clear: own } of said) {
      const yes = readYes(field, words, text);
      if (yes !== null) return { value: yes, ...clear(own) };
    }
    return closed(field, meansYes(field, words) ? true : NO.test(words) ? false : null, context, title);
  }
  // Which record is meant is not for words to say. One refused value would take the other steps for this record along.
  if (field.type === 'relation') return null;
  if (typed && quotedWhole(message, words)) {
    const found = readValue(field, words, words, today, dayFirst);
    if (found !== null) return { value: found };
  }
  for (const each of saying(said, words).toSorted((a, b) => Number(clearly(b, words, typed)) - Number(clearly(a, words, typed)))) {
    const found = readValue(field, words, each.text, today, dayFirst);
    if (found !== null) return { value: found, ...clear(clearly(each, words, typed)) };
  }
  const name = (option: string) => lower(option.replaceAll('_', ' '));
  if (field.type === 'choice') return closed(field, field.options?.find((option) => name(option) === name(words)) ?? null, context, title);
  for (const { text, of } of saying(earlier(context), words)) {
    const found = readValue(field, words, text, today, dayFirst);
    // A day that was named earlier, such as tomorrow, is another one now.
    if (found === null || (field.type === 'date' && !/\d/.test(words))) continue;
    // "Mai T. has 555 0100, shall I copy it?" and a yes. The value is one of a record, so that record is where it comes from.
    return of === 'message' ? { value: found, ...EARLIER } : heldBy(field, words, text, context, copied) ?? { value: found, ...suggested(words, found, context) };
  }
  return null;
}
/** The one record that has just this value in the same field. When there are several, the one that is named beside the value. */
function heldBy(field: Field, words: string, sentence: string, context: CheckContext, copied: (record: StoredRecord | null) => Marks): Given | null {
  const { known, record, collections, version } = context;
  const all = [...known].flatMap((id) => {
    const own = record(id);
    const fields = (own && collections.get(own.collectionId)?.fields) ?? [];
    const same = fields.find(({ key }) => key === field.key);
    const value = own && same && alike(same, field) ? own.data[same.key] : null;
    return own && value !== null && value !== undefined && fold(String(value)).join('') === fold(words).join('') ? [{ id, value, title: String(own.data[fields[0]!.key] ?? '') }] : [];
  });
  const named = all.length > 1 ? all.filter(({ title }) => title && says(sentence, title)) : all;
  if (named.length !== 1) return null;
  const [{ id, value }] = named as [typeof all[number]];
  return { value, source: { recordId: id, field: field.key, version: version(id) }, ...copied(record(id)) };
}
/** A model may write "21 January 2027" as 2027-01-21. These are the words Lumen reads as that day itself, or the day as it is when nobody said it. */
function dayIn(field: Field, day: string, context: CheckContext) {
  const { said, today, dayFirst } = context;
  for (const { text } of [...said, ...earlier(context)]) {
    const parts = text.split(/\s+/);
    for (let length = Math.min(5, parts.length); length; length -= 1) for (let at = 0; at + length <= parts.length; at += 1) {
      const words = parts.slice(at, at + length).join(' ').replace(/[.,;:!?)]+$/, '');
      if (readValue(field, words, text, today, dayFirst) === day) return words;
    }
  }
  return day;
}
const NO = /^(?:no|false|off|không|chưa|tắt)$/iu;
/** "Close them all": the words for a yes or for one of a few choices can be any. The card says that this is how Lumen read them. */
const closed = (field: Field, value: RecordValue, context: CheckContext, title?: string): Given | null => value === null ? null : { value, ...wordless('choose', context, { records: [title], fields: [...fieldNames(field), ...(typeof value === 'string' ? [value.replaceAll('_', ' ')] : [])] }) };
/** A field that gets empty has no words of its own in the message either. A name is never taken away. */
const emptied = (field: Field, { fields }: Collection, context: CheckContext, title?: string): Given | null => field.key === fields[0]!.key || field.type === 'boolean' ? null : { value: null, ...wordless('clear', context, { records: [title], fields: fieldNames(field) }) };

/** Whether a value of one field can stand in another as it is. */
const alike = (from: Field, to: Field) => from.type === to.type ? from.type !== 'relation' || from.target === to.target
  : ['text', 'longtext'].includes(from.type) && ['text', 'longtext'].includes(to.type);

function valid(collection: Collection, data: RecordData) {
  try { desktopRecord(collection.id, collection.fields, data); return true; } catch { return false; }
}

type Drop = (steps: readonly PlanStep[], reason: LeftReason) => void;
/** What a step changes. Two of the same are one, and two that disagree are none. */
const place = (step: PlanStep) => step.do === 'edit' ? `edit ${step.recordId} ${step.field}`
  : step.do === 'add' ? `add ${step.collectionId} ${lower(String(Object.values(step.data)[0]))}` : `link ${[step.from, step.to].sort().join(' ')} ${lower(step.label)}`;
const content = (step: PlanStep) => JSON.stringify(step.do === 'edit' ? step.after : step.do === 'add' ? step.data : step.do);
function once(steps: readonly PlanStep[], drop: Drop) {
  for (const [, same] of Map.groupBy([...steps], place)) {
    if (same.length === 1) continue;
    if (new Set(same.map(content)).size > 1) drop(same, 'differs');
    else drop(same.slice(1), 'there');
  }
}

/** Done and the status of a task are one thing that is kept twice: the app sets each from the other. So one step is enough for both. */
const isTask = (collectionId: string) => collectionId === 'default-tasks';
const agree = (done: RecordValue | undefined, status: RecordValue | undefined) => (done === true) === (status === 'done');
function finished(steps: readonly PlanStep[], context: CheckContext, drop: Drop) {
  const edits = steps.filter((step): step is Edit => step.do === 'edit' && isTask(context.record(step.recordId)?.collectionId ?? ''));
  for (const [, own] of Map.groupBy(edits, (step) => step.recordId)) {
    const [done, status] = ['done', 'status'].map((key) => own.find(({ field }) => field === key));
    if (!done || !status) continue;
    if (agree(done.after, status.after)) drop([done.after ? status : done], 'there');
    else drop([done, status], 'differs');
  }
}

/** Everything for one record has to fit together, because it is written as one edit. */
function whole(steps: PlanStep[], context: CheckContext, drop: Drop) {
  const edits = steps.filter((step): step is Edit => step.do === 'edit');
  for (const [recordId, own] of Map.groupBy(edits, (step) => step.recordId)) {
    const record = context.record(recordId)!;
    const start = own.find(({ field }) => field === 'start_date');
    if (record.collectionId === 'default-events' && typeof start?.after === 'string' && record.data.end_date && !own.some(({ field }) => field === 'end_date')) {
      const end: Edit = { id: `${start.id}e`, do: 'edit', recordId, field: 'end_date', before: record.data.end_date, after: addDays(String(record.data.end_date), daysFrom(String(record.data.start_date), start.after)), with: start.id };
      steps.splice(steps.indexOf(start) + 1, 0, end);
      own.push(end);
    }
    if (!context.fitting(recordId, asFields(own))) drop(own, 'refused');
  }
}
/**
 * "Linh works for Bao, connect them" is one wish. That the name also fits a text field of Linh is what the model made of it,
 * so that step is not chosen beforehand, unless the message names the field.
 */
function onceSaid(steps: PlanStep[], context: CheckContext) {
  const title = (id: string) => { const made = steps.find((step) => step.do === 'add' && `${NEW}${step.id}` === id); return made?.do === 'add' ? String(Object.values(made.data)[0]) : titleOf(context.record(id), context); };
  steps.forEach((step, index) => {
    if (step.do !== 'edit' || step.source || typeof step.after !== 'string') return;
    const field = context.collections.get(context.record(step.recordId)!.collectionId)!.fields.find(({ key }) => key === step.field)!;
    if (!['text', 'longtext'].includes(field.type) || fieldNames(field).some((name) => says(context.message, name))) return;
    const others = steps.flatMap((other) => other.do !== 'connect' || ![other.from, other.to].includes(step.recordId) ? [] : [title(other.from === step.recordId ? other.to : other.from)]);
    if (others.some((name) => name && lower(name) === lower(step.after as string))) steps[index] = { ...step, unsure: true };
  });
}
export const asFields = (edits: readonly Edit[]): FieldValue[] => edits.map(({ field, before, after }) => ({ key: field, before, after }));

/**
 * The steps that cannot be saved as they stand: a value or connection is another one now, or something they need is gone,
 * restricted or taken. Looked at when a card is shown and again when Save is pressed.
 */
export function outdated(steps: readonly PlanStep[], context: Pick<CheckContext, 'record' | 'collections' | 'open' | 'connection' | 'existing' | 'fitting'>): Set<string> {
  const late = new Set<string>();
  const says = ({ recordId, field }: ValueSource, value: RecordValue) => sameValue(context.record(recordId)?.data[field], value);
  for (const step of steps) {
    if (step.do === 'edit') {
      const record = context.record(step.recordId);
      const now = record?.data[step.field] ?? null;
      const there = record && context.collections.get(record.collectionId)?.fields.some(({ key }) => key === step.field);
      if (!there || (!sameValue(now, step.before) && !sameValue(now, step.after)) || (step.source && !says(step.source, step.after))) late.add(step.id);
    } else if (step.do === 'add') {
      const collection = context.collections.get(step.collectionId);
      const known = collection && Object.keys(step.data).every((key) => collection.fields.some((field) => field.key === key));
      if (!known || !context.open(step.collectionId) || !valid(collection, step.data) || context.existing(step.collectionId, String(step.data[collection.fields[0]!.key])).length
        || Object.entries(step.sources ?? {}).some(([key, source]) => !says(source, step.data[key]!))) late.add(step.id);
    } else if ([step.from, step.to].some((id) => !id.startsWith(NEW) && !context.record(id))) late.add(step.id);
    else if (step.do === 'disconnect') {
      const connection = context.connection(step.connection);
      if (connection?.status !== 'active' || connection.updatedAt !== step.updatedAt) late.add(step.id);
    }
  }
  for (const [recordId, edits] of Map.groupBy(steps.filter((step): step is Edit => step.do === 'edit' && !late.has(step.id)), (step) => step.recordId)) {
    if (!context.fitting(recordId, asFields(edits))) for (const { id } of edits) late.add(id);
  }
  // A step goes with the ones it needs, and an event is not moved without its end.
  for (let size = -1; size !== late.size;) {
    size = late.size;
    for (const step of steps) if (needs(step).some((id) => late.has(id)) || (step.do === 'edit' && step.with && late.has(step.id))) { late.add(step.id); if (step.do === 'edit' && step.with) late.add(step.with); }
  }
  return late;
}
