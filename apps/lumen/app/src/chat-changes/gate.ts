import type { Collection, StoredRecord } from '../db/store';
import type { LinkedRecord } from '../db/links';
import { desktopRecord } from '../domain/desktop-records';
import { addDays } from '../domain/repeat-dates';
import { type Field, type RecordData, type RecordValue, sameValue } from '../domain/fields';
import { ORGANIZATIONS } from '../mind/types';
import { redactStoredText } from '../secrets/redact';
import { daysFrom } from './days';
import { asTitle, isPeople, type Names, withoutArticle } from './names';
import { fillable, type RawChange, type Reading } from './reader';
import { ASKED, type AskReason, type ChangeOp, type ChangePayload, type FieldValue, forOne } from './types';
import { around, meansYes, readBoth, readValue, readYes } from './values';
import { asksFor, asksInto, CONNECT_NAMES, datasetNames, ends, escape, fieldNames, forPronoun, holdOf, isLead, isRework, isSelf, isWorksAt, lower, marksAs, placeOf, says, type Sentence, TICKS_OFF, tidy, vietnamese, WORKS_AT } from './words';

/**
 * Decides which of a model's proposals become a card. Nothing is written here or because of it: a person presses Save.
 * A card still has to be right, so it is offered only when the person's own sentence holds the name and the value, both
 * of them whole, and says that it is so. Whatever is unclear becomes no card.
 */
export const GATE = { options: 100, title: 200, value: 120, near: 4, far: 6 } as const;

export interface GateContext {
  sentences: Sentence[];
  /** Titles that stood in [[ ]], by the number of their sign. */
  named: string[];
  names: Names;
  /** The datasets a chat may write to, by id. */
  collections: ReadonlyMap<string, Collection>;
  record: (id: string) => StoredRecord;
  describe: (id: string) => LinkedRecord | null;
  /** Whether a dataset is part of this chat as a whole. */
  open: (collectionId: string) => boolean;
  /** Whether the message is about an organization and this record belongs to others. */
  elsewhere: (record: StoredRecord) => boolean;
  /** Entries of a dataset with this title. A task that is done does not count. */
  existing: (collectionId: string, title: string) => string[];
  /** Whether two records are connected in this way already, or in any way when no word is given. */
  linked: (a: string, b: string, label: string) => boolean;
  /** Whether Save could write these values into this record. */
  fitting: (id: string, fields: readonly FieldValue[]) => boolean;
  today: string;
  /** The app is in Vietnamese, where 02/01 is always the second of January. */
  dayFirst: boolean;
}
export interface Judged {
  changes: ChangePayload[];
  /** The message says something about the person. */
  self: boolean;
  /** It says something that is in the records already. */
  there: boolean;
}

interface Name { said: string; real: string }
/** The records a name can mean. `exact` when it is one of them for certain. */
interface Subject { ids: string[]; exact: boolean; /** Nobody has this name yet. */ free: boolean; /** The whole name, as the message gives it. */ called: string }
const wordsIn = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
/** Every word in capitals, as in a name. Only such a text may hold words like "old" or "not". */
const isTitle = (text: string) => text.split(/\s+/).every((word) => /^[\p{Lu}\p{N}&]/u.test(word));

export function judge(reading: Reading, context: GateContext): Judged { return new Gate(context).run(reading); }

class Gate {
  private readonly found: ChangePayload[] = [];
  private self = false;
  private there = false;
  /** The message names an end too, so it is not Lumen's to work out. */
  private end = false;
  /** The message asks for something, so "tick off [title]" can only mean that it is done. */
  private request = false;
  /** A model that takes the message for a yes to an offer as well has not understood it, as with "sure, and Mai lives on Mars". */
  private mixed = false;
  /** Sentences in which a name stands for the pronoun. */
  private readonly pairs: Sentence[] = [];
  private readonly unclear = new Set<string>();
  /** Words in capitals that are no part of a name: the names of fields and datasets. */
  private readonly labels: ReadonlySet<string>;
  /** The names of all fields. */
  private readonly fields: ReadonlySet<string>;
  constructor(private readonly context: GateContext) {
    this.fields = new Set([...context.collections.values()].flatMap((collection) => collection.fields.flatMap(fieldNames)));
    this.labels = new Set([...context.collections.values()].flatMap((collection) => [...datasetNames(collection), ...collection.fields.flatMap(fieldNames)]).flatMap((name) => name.split(' ')));
  }

  run({ message, agrees, changes }: Reading): Judged {
    // A story, a joke or how it once was is no change, whatever the model lists for it.
    if (message !== 'request' && message !== 'fact') return { changes: [], self: false, there: false };
    this.request = message === 'request';
    this.mixed = agrees;
    // Entries first, so that what is said about a new one goes into it.
    // "Mark it as done": some models call that over. The value itself says how it is now, so it counts for a yes or no and for a status.
    const said = changes.filter(({ state, kind }) => state === 'new' || (state === 'ended' && kind === 'field'));
    said.forEach((change) => this.pair(change));
    const last = [...fieldNames({ key: 'end_date', label: 'End date' }), 'end'];
    this.end = changes.some(({ kind, field }) => kind === 'field' && last.includes(plainField(field)));
    // A new entry is made only when somebody asks for it.
    if (message === 'request') for (const change of said) if (change.kind === 'record' || change.kind === 'task') this.create(change);
    for (const change of said) {
      if (change.kind === 'field') this.field(change);
      else if (change.kind === 'link') this.link(change);
    }
    const kept = this.found.filter(({ ops: [op] }) => op?.op !== 'set' || op.fields.length).filter((change) => this.savable(change));
    return { changes: kept, self: this.self, there: this.there };
  }

  /** Whether Save could write the change. Of a day that can be two, each has to be one that can be saved. */
  private savable({ ops: [op], ask, days }: ChangePayload) {
    if (op?.op !== 'set') return true;
    return days ? days.options.every((fields) => this.writable({ ...op, fields })) : this.writable(op, ask);
  }
  /** Moves the end of an event along with its start. False when Save could not write this, because then nothing is offered. */
  private writable(op: Extract<ChangeOp, { op: 'set' }>, ask?: ChangePayload['ask']) {
    const ids = op.recordId === ASKED ? ask!.options : [op.recordId];
    const start = op.fields.find(({ key }) => key === 'start_date')?.after;
    if (typeof start === 'string' && !op.fields.some(({ key }) => key === 'end_date')) {
      const ends = ids.map((id) => ({ id, data: this.context.record(id).data })).filter(({ id }) => this.context.record(id).collectionId === 'default-events')
        .map(({ id, data }) => ({ id, before: data.end_date ?? null, after: addDays(String(data.end_date), daysFrom(String(data.start_date), start)) }));
      const [first] = ends;
      // Events of one name with other lengths have no end in common, so one card cannot show it.
      if (first && (this.end || ends.some(({ after }) => after !== first.after))) return false;
      if (first) {
        op.fields.push({ key: 'end_date', before: ask ? null : first.before, after: first.after });
        for (const { id, before } of ask ? ends : []) ask!.before![id]!.end_date = before;
      }
    }
    return ids.every((id) => this.context.fitting(id, forOne(op.fields, ask, id)));
  }

  /** The words as they were typed, with a [[title]] put back. Null for a text that must not be stored. */
  private typed(text: string, max: number): Name | null {
    const clean = tidy(text).replace(/^[\s"'“”‘’:,.-]+|[\s"'“”‘’:,;.!-]+$/gu, '');
    const title = /^Record(\d+)$/i.exec(clean);
    const real = title ? this.context.named[Number(title[1]) - 1] ?? '' : clean;
    return real && real.length <= max && !/…|\bRecord\d+\b/u.test(real) && redactStoredText(real) === real && !real.includes('[redacted]') ? { said: clean, real } : null;
  }

  private sentence(...parts: string[]) {
    return [...this.context.sentences, ...this.pairs].find(({ text }) => parts.every((part) => says(text, part)));
  }

  /**
   * "I spoke with Mai. Her new number is ...": the name stands in the sentence before. It takes the place of the pronoun,
   * and every check looks at that sentence as at any other. Only when these two sentences begin the message, the first
   * holds nothing but the writer, one deed, the name and a time, and the second says only what the pronoun's field is.
   * The card still asks whether it is about this one.
   */
  private pair({ name, value }: RawChange) {
    const [said, wanted] = [this.typed(name, GATE.value)?.said, this.typed(value, GATE.value)?.said];
    if (!said || !wanted || isSelf(said) || this.sentence(said, wanted)) return;
    const { sentences } = this.context;
    const at = sentences.findIndex(({ text }) => says(text, wanted));
    const [before, sentence] = [sentences[at - 1], sentences[at]];
    const place = at === 1 && before && !before.withdrawn && around(before.text, said);
    if (!place || !sentence || !ALONE.test(place.before) || !WHEN_ONLY.test(place.after)) return;
    const text = forPronoun(sentence.text, said, wanted, this.fields);
    if (text) this.pairs.push({ ...sentence, text });
  }

  /** Whether a sentence states something, and why it may still not be meant. Null when nothing may be offered from it. */
  private states(sentence: Sentence, name: string, value: string, label: string[] = [], into?: Collection): AskReason[] | null {
    const { text, under, withdrawn, after, pasted } = sentence;
    // After "Add a contact:" stands what the person wants to have in it.
    const list = (head: string) => into && asksInto(head, into);
    if ((under !== null && !list(under)) || withdrawn || this.context.sentences.some((each) => isRework(each.text))) return null;
    // "Linh sent me this: Mai's phone is ..." has name and value after the colon. In "Mai: phone ..." the name stands before it.
    const colon = text.search(/[:：](?!\d)/);
    if (colon >= 0 && !list(text.slice(0, colon)) && placeOf(text.slice(colon), name) >= 0 && placeOf(text.slice(colon), value) >= 0) return null;
    const hold = holdOf(text, [name, value].filter(isTitle).concat(label));
    if (hold === 'question' || hold === 'not') return null;
    return [...(hold === 'doubt' || after || this.mixed ? ['unsure' as const] : []), ...(pasted ? ['pasted' as const] : []), ...(this.pairs.includes(sentence) ? ['about' as const] : [])];
  }

  private subject(name: Name, { text }: Sentence, fits: (record: LinkedRecord) => boolean): Subject {
    const none = { ids: [], exact: false, free: false, called: name.real };
    const { names, describe } = this.context;
    if (name.said !== name.real) {
      const { ids } = names.find(name.real, (record) => fits(record) && lower(record.title) === lower(name.real));
      return { ...none, ids, exact: ids.length === 1 };
    }
    const whole = this.whole(text, name.said);
    if (!whole) return none;
    const found = names.find(whole, fits);
    // "Mai Tran" stands in the sentence while the model says only "Mai". Somebody unknown is nobody else.
    if (lower(whole) !== lower(name.said)) return found.sure && found.ids.length === 1 ? { ids: found.ids, exact: true, free: false, called: whole } : none;
    if (!found.ids.length) return { ...none, free: isTitle(whole) };
    const full = found.ids.filter((id) => says(text, describe(id)?.title ?? '') && lower(describe(id)!.title).length > lower(whole).length);
    if (full.length === 1) return { ids: full, exact: true, free: false, called: describe(full[0]!)!.title };
    // Typed in small letters, "mai" can go on with any word after it.
    const title = lower(describe(found.ids[0]!)?.title ?? '');
    return { ids: found.ids, exact: found.sure && found.ids.length === 1 && (isTitle(whole) || title === lower(whole) || title === lower(whole).replace(/^the\s+/, '')), free: false, called: whole };
  }

  /** People with this name whose record has no such field, or another one of that name. They can be the one that was meant, so the card says so. */
  private others({ ids: all, called }: Subject, ids: string[]) {
    const { names, describe, collections } = this.context;
    const people = (id: string) => isPeople(collections.get(describe(id)!.collectionId)!);
    if (!ids.some(people)) return [];
    const found = names.find(called);
    return [...new Set([...all, ...(found.sure ? found.ids : [])])].filter((id) => !ids.includes(id) && people(id));
  }

  /** A name with everything that belongs to it in the sentence: "Mai" in "Mai Nguyen's phone" is "Mai Nguyen". */
  private whole(text: string, said: string): string | null {
    const place = around(text, said);
    if (!place || /^[-‐_/@][\p{L}\p{N}]/u.test(place.after) || /[\p{L}\p{N}][-‐_/@]$/u.test(place.before)) return null;
    const part = (word: string) => !this.labels.has(lower(word)) && !/^Record\d/.test(word);
    const next: string[] = [];
    for (let rest = place.after, found; (found = /^\s+(\p{Lu}[\p{L}\p{M}-]*)/u.exec(rest)) && part(found[1]!); rest = rest.slice(found[0].length)) next.push(found[1]!);
    const last: string[] = [];
    for (let rest = place.before, found; (found = /(?:^|\s)(\p{Lu}[\p{L}\p{M}-]*|an)\.?\s+$/u.exec(rest)) && part(found[1]!); rest = rest.slice(0, found.index)) {
      // The first word of a sentence has a capital anyway. It counts when somebody is called so, and "An" and "A" can be names.
      if (found.index === 0 && !/^An?$/i.test(found[1]!) && !this.context.names.hasWord(found[1]!)) break;
      last.unshift(found[1]!);
    }
    return [...last, place.typed, ...next].join(' ');
  }

  private field(change: RawChange) {
    const [name, value] = [this.typed(change.name, GATE.value), this.typed(change.value, GATE.value)];
    if (!name || !value) return;
    const over = change.state === 'ended';
    if (isSelf(name.said)) {
      if (!over && this.context.sentences.some(({ text, hold }) => !hold && says(text, value.said))) this.self = true;
      return;
    }
    const wanted = plainField(change.field);
    const fieldOf = (collectionId: string) => {
      const collection = this.context.collections.get(collectionId);
      return collection && fillable(collection).find((field) => fieldNames(field).includes(wanted));
    };
    // What is said about a new entry of this message goes into it.
    const created = this.found.find(({ ops: [op] }) => op?.op === 'create' && lower(titleOf(op, this.context)) === lower(name.real));
    const [op] = created?.ops ?? [];
    if (created && op?.op === 'create') {
      const field = fieldOf(op.collectionId);
      const read = field && !over && this.said(field, name, value, [], this.context.collections.get(op.collectionId));
      if (field && read && read.other) created.reason ??= 'day';
      if (!field || !read || read.other || op.data[field.key]) return;
      const data = { ...op.data, [field.key]: read.value };
      if (!this.valid(op.collectionId, data)) return;
      op.data = data;
      created.reason ??= read.reasons[0];
      if (read.target && field.key === 'organisation') created.ops.push({ op: 'link', sourceId: ASKED, targetId: read.target, label: read.label });
      return;
    }
    const sentence = this.sentence(name.said, value.said) ?? this.sentence(name.said);
    if (!sentence) return;
    const subject = this.subject(name, sentence, (record) => Boolean(fieldOf(record.collectionId)));
    if (!subject.ids.length) { if (subject.free && !over) this.newPerson(name, value, wanted); return; }
    const field = fieldOf(this.context.describe(subject.ids[0]!)!.collectionId)!;
    if (over && field.type !== 'boolean' && !(field.type === 'choice' && field.key === 'status' && fieldNames({ key: 'done', label: 'Done' }).includes(lower(value.real)))) return;
    const ids = subject.ids.filter((id) => fieldOf(this.context.describe(id)!.collectionId)?.key === field.key);
    const read = this.said(field, name, value, ids);
    if (!read || (over && read.reasons.length)) return;
    const others = this.others(subject, ids);
    // One question on a card is enough. Who is meant and which day would be two.
    if (read.other && (!subject.exact || others.length)) return;
    const link = (sourceId: string): ChangeOp[] => read.target && field.key === 'organisation' ? [{ op: 'link', sourceId, targetId: read.target, label: read.label }] : [];
    const ask = () => this.ask({ name: name.real, ids, others }, field.key, read.value, link(ASKED), read.reasons[0]);
    if (!subject.exact) return ask();
    const record = this.context.record(ids[0]!);
    if (this.context.elsewhere(record)) read.reasons.push('elsewhere');
    const before = record.data[field.key] ?? null;
    // A day that can be two may be the other one, and what the model calls over is not what the record says.
    if (!read.other && (sameValue(before, read.value) || (typeof before === 'string' && typeof read.value === 'string' && lower(before) === lower(read.value)))) { this.there ||= !over; return; }
    if (others.length) return ask();
    if (read.other) {
      const options = [read.value, read.other].sort().map((after) => [{ key: field.key, before, after }]);
      if (this.found.some(({ days, ops: [op] }) => days && op?.op === 'set' && op.recordId === record.id && JSON.stringify(days.options) === JSON.stringify(options))) return;
      this.found.push({ ...(read.reasons[0] && { reason: read.reasons[0] }), days: { said: value.real, options }, ops: [{ op: 'set', recordId: record.id, fields: [{ key: field.key, before, after: null }] }] });
      return;
    }
    this.set(record.id, { key: field.key, before, after: read.value }, link(record.id).filter((each) => each.op === 'link' && each.targetId !== record.id), read.reasons[0]);
  }

  /** Several people have this name, or it is not written as in the record: the person picks. */
  private ask({ name, ids, others }: { name: string; ids: string[]; others: string[] }, key: string, after: RecordValue, link: ChangeOp[], reason?: AskReason) {
    const options = ids.slice(0, GATE.options);
    const before = Object.fromEntries(options.map((id) => [id, { [key]: this.context.record(id).data[key] ?? null }]));
    const same = this.found.find((item) => item.ask?.before && item.ask.options.join() === options.join() && item.reason === reason);
    if (same?.ops[0]?.op === 'set' && !same.ops[0].fields.some((field) => field.key === key)) {
      same.ops[0].fields.push({ key, before: null, after });
      for (const id of options) Object.assign(same.ask!.before![id]!, before[id]);
      same.ask!.others = [...new Set([...same.ask!.others ?? [], ...others])];
      same.ops.push(...link);
      return;
    }
    this.found.push({ ask: { name, options, before, ...more(ids), others }, ...(reason && { reason }), ops: [{ op: 'set', recordId: ASKED, fields: [{ key, before: null, after }] }, ...link] });
  }

  /** What is said about one record in one message is one change, with one Undo. Two values for one field are no clear one. */
  private set(recordId: string, field: FieldValue, link: ChangeOp[], reason?: AskReason) {
    const place = `${recordId}:${field.key}`;
    const all = this.found.filter(({ ops: [op], days }) => !days && op?.op === 'set' && op.recordId === recordId);
    for (const { ops } of all) {
      const [op] = ops;
      const other = op?.op === 'set' && op.fields.find(({ key }) => key === field.key);
      if (!other || op?.op !== 'set') continue;
      if (sameValue(other.after, field.after)) return;
      this.unclear.add(place);
      op.fields = op.fields.filter((each) => each !== other);
      if (field.key === 'organisation') ops.splice(1);
    }
    if (this.unclear.has(place)) return;
    const same = all.find((item) => item.reason === reason && item.ops[0]?.op === 'set' && item.ops[0].fields.length);
    if (same?.ops[0]?.op === 'set') { same.ops[0].fields.push(field); same.ops.push(...link); return; }
    this.found.push({ ...(reason && { reason }), ops: [{ op: 'set', recordId, fields: [field] }, ...link] });
  }

  /** The value of a field as the sentence says it about this one, or null when anything about it is unclear. */
  private said(field: Field, name: Name, value: Name, ids: string[], into?: Collection): { value: RecordValue; /** The day can also be this one. */ other?: string; target?: string; label: string; reasons: AskReason[] } | null {
    const sentence = this.sentence(name.said, value.said) ?? (field.type === 'boolean' ? this.sentence(name.said) : undefined);
    if (!sentence) return null;
    const { text } = sentence;
    const reasons = this.states(sentence, name.said, value.said, fieldNames(field).filter((label) => says(text, label)).sort((a, b) => b.length - a.length).slice(0, 1), into);
    const about = reasons && this.about(field, name.said, value.said, text, ids);
    if (!reasons || !about) return null;
    if (about === 'about') reasons.push('about');
    const label = WORKS_AT[vietnamese(text) ? 'vi' : 'en'];
    if (field.type === 'boolean') {
      const yes = readYes(field, value.real, text);
      if (yes !== null) return { value: yes, label, reasons };
      const order = field.key === 'done' && name.said !== name.real && meansYes(field, value.real) && this.order(text, name.said, ids);
      if (!order || !(marksAs(order.words, fieldNames(field)) || (this.request && TICKS_OFF.test(order.words)))) return null;
      return { value: true, label, reasons: order.alone && !TICKS_OFF.test(order.words) ? reasons : [...reasons, 'unsure'] };
    }
    if (field.type === 'relation' || field.key === 'organisation') return this.place(field, value, text, label, reasons);
    const read = value.said === value.real ? readValue(field, value.real, text, this.context.today, this.context.dayFirst) : field.type === 'text' ? value.real : null;
    if (read !== null) return { value: read, label, reasons };
    const both = value.said === value.real && readBoth(field, value.real, text, this.context.today);
    return both ? { value: both[0], other: both[1], label, reasons } : null;
  }

  /**
   * The words around a title and the word for its kind, in its own part of the sentence: "Mark as done" of "The hall is ready, mark
   * as done the task [title]". `alone` when the sentence has no other part, which can be a condition: "Once the hall is ready, ...".
   */
  private order(text: string, title: string, ids: string[]): { words: string; alone: boolean } | null {
    const part = text.split(/[,;–—]\s+/).find((each) => says(each, title)) ?? text;
    const place = around(part, title);
    const collection = ids[0] && this.context.collections.get(this.context.describe(ids[0])!.collectionId);
    if (!place || !collection) return null;
    const kinds = datasetNames(collection).flatMap(ends).map(escape).join('|');
    const before = place.before.replace(new RegExp(`\\s(?:(?:the|my)\\s+)?(?:${kinds})\\s*$`, 'iu'), '').replace(/[\s:]*$/u, '');
    const rest = text.replace(part, '');
    return { words: `${before} ${place.after.replace(/[\s.!]*$/u, '').trim()}`.trim(), alone: !rest || isLead(rest) };
  }

  /** A value that is a record: where somebody works, or what a field points to. */
  private place(field: Field, value: Name, text: string, label: string, reasons: AskReason[]) {
    const { names, collections, describe } = this.context;
    const fits = (record: LinkedRecord) => field.type === 'relation' ? record.collectionId === field.target
      : collections.get(record.collectionId)?.kind === 'dataset' && !['default-events', 'default-transactions'].includes(record.collectionId);
    const known = names.find(value.real, fits);
    const target = known.sure && known.ids.length === 1 ? known.ids[0] : undefined;
    if (value.said === value.real && readValue({ key: 'name', label: field.label, type: 'text' }, value.real, text, this.context.today) === null) return null;
    if (field.type === 'relation') return target ? { value: target, target, label, reasons } : null;
    // "Bến Cảng" in "phòng khám Bến Cảng" is a part of a name that Lumen has.
    const longer = names.within(text).filter((record) => fits(record) && record.id !== target && lower(record.title) !== lower(value.real) && says(record.title, value.real));
    if (longer.length || known.ids.length > 1) return null;
    // A place with exactly this name is meant, even when its name has a word of somebody's in it: An Phat, and there is An Nguyen.
    const place = target && lower(describe(target)!.title) === lower(value.real);
    if (names.within(value.real).some((record) => collections.get(record.collectionId)?.kind === 'contacts' && !(place && lower(record.title) !== lower(value.real)))) return null;
    return { value: target ? describe(target)!.title : withoutArticle(value.real), target, label, reasons };
  }

  /**
   * Whether the value is said about this one: nobody else stands between, and the name is not only somebody's "Mai's
   * brother". 'about' when it is a day of something of this one, so that the card asks.
   */
  private about(field: Field, name: string, value: string, sentence: string, ids: string[]): boolean | 'about' {
    const [clean, text] = [tidy(sentence), lower(sentence)];
    if (clean.length !== text.length) return false;
    const at = placeOf(text, name);
    const after = at + lower(name).length;
    const labels = fieldNames(field);
    const own = labels.map((label) => ({ label, at: placeOf(text, label) })).filter((item) => item.at >= 0).sort((a, b) => b.label.length - a.label.length);
    const until = field.type === 'boolean' ? text.length : placeOf(text, value);
    if (until < 0) return false;
    // "The deadline for the report is 2 May": that word is the day, the model chose the field for it, and the card names it. With a
    // person the word can be somebody else, as in "Mai's brother", and what is finished or costs something can be a part of the thing.
    const person = !ids.length || ids.some((id) => isPeople(this.context.collections.get(this.context.describe(id)!.collectionId)!));
    const free = !person && field.type === 'date';
    let ask = false;
    // The status of a task and whether it is done are one thing.
    const named = field.type === 'boolean' ? [...labels, ...fieldNames({ key: 'status', label: 'Status' })] : labels;
    const adjective = /^(?:new|current|own|work|home|private|personal|mobile|main)\s+/;
    const rest = /^['’]s?\s+(.*)$/u.exec(text.slice(after));
    if (rest && !named.some((label) => rest[1]!.replace(adjective, '').startsWith(label))) {
      if (!free) return false;
      ask = !/^\S+(?:\s+(?:is|là)|:)\s/u.test(rest[1]!);
    }
    const before = text.slice(0, at);
    // "The logo for the big Falcon project" is still the logo. "Of course Mai" has nothing before it that could be hers.
    const of = (person ? /(?:^|\s)(?:của|of|for|cho)\s+(?:(?:anh|chị|cô|chú|bác|ông|bà|bạn|em)\s+)?$/u : /(?<=\S)\s+(?:của|of|for|cho)\s+(?:\p{L}+\s+){0,3}$/u).exec(before);
    if (of && !named.some((label) => before.slice(0, of.index).trimEnd().replace(/\s+(?:mới|hiện tại)$/u, '').endsWith(label))) {
      if (!free) return false;
      ask ||= wordsIn(before.slice(0, of.index)) > 2 || !/^(?:\s+(?:bây giờ\s+|giờ\s+)?(?:is|là)|:)\s/u.test(text.slice(after));
    }
    const between = own.length ? Math.min(...own.map((item) => wordsIn(item.at >= at ? text.slice(after, item.at) : text.slice(item.at + item.label.length, at)))) : wordsIn(until > at ? text.slice(after, until) : text.slice(until + lower(value).length, at));
    if (between > (own.length ? GATE.near : GATE.far)) return false;
    // "Mai's phone is 1 and Linh's is 2": the second value is not Mai's.
    const start = Math.min(at, ...own.map((item) => item.at));
    let region = until > start ? clean.slice(start, until) : clean.slice(until + lower(value).length, Math.max(after, start));
    const mine = [...ids.map((id) => this.context.describe(id)!.title), name, ...own.map(({ label }) => label)].sort((a, b) => b.length - a.length);
    for (const each of mine) for (let place = placeOf(region, each); place >= 0; place = placeOf(region, each)) region = `${region.slice(0, place)}…${region.slice(place + lower(each).length)}`;
    return !/(?<![\p{L}\p{N}'’])\p{Lu}\p{Ll}/u.test(region) && !this.context.names.within(region).some((record) => !ids.includes(record.id)) && (ask ? 'about' : true);
  }

  /** Somebody who is in no record yet. Only in a chat that contacts are a part of, because elsewhere they may well be known. */
  private newPerson(name: Name, value: Name, wanted: string) {
    const contacts = [...this.context.collections.values()].find((collection) => collection.kind === 'contacts' && this.context.open(collection.id));
    const field = contacts && fillable(contacts).find((item) => fieldNames(item).includes(wanted));
    if (!contacts || !field || !isName(name.real) || this.context.names.find(name.real).ids.length) return;
    const read = this.said(field, name, value, []);
    if (!read || read.other) return;
    const data = { [contacts.fields[0]!.key]: asTitle(name.real), [field.key]: read.value };
    if (!this.valid(contacts.id, data)) return;
    this.found.push({ reason: read.reasons[0] ?? 'new', ops: [{ op: 'create', collectionId: contacts.id, data },
      ...(read.target && field.key === 'organisation' ? [{ op: 'link' as const, sourceId: ASKED, targetId: read.target, label: read.label }] : [])] });
  }

  private link(change: RawChange) {
    const [from, to] = [this.typed(change.name, GATE.value), this.typed(change.value, GATE.value)];
    if (!from || !to) return;
    const sentence = this.sentence(from.said, to.said);
    if (isSelf(from.said) || isSelf(to.said)) {
      if (sentence && !sentence.hold) this.self = true;
      return;
    }
    if (!sentence) return;
    const words = tidy(change.field).slice(0, 60);
    // "Works at" is a field of a contact, and the connection comes with it.
    if (isWorksAt(words) && this.context.names.find(from.real, (record) => this.context.collections.get(record.collectionId)?.fields.some(({ key }) => key === 'organisation') ?? false).ids.length) {
      return this.field({ ...change, kind: 'field', field: 'organisation' });
    }
    const reasons = this.states(sentence, from.said, to.said);
    const command = CONNECT_NAMES.some((name) => says(sentence.text, name));
    const label = words && says(sentence.text, words) && !CONNECT_NAMES.includes(lower(words)) ? lower(words) : '';
    if (!reasons || (!command && !label)) return;
    // "Mai's brother is a friend of Linh" is about the brother. "Mai's sister is Linh" is about both.
    for (const { said } of [from, to]) {
      const rest = /^['’]s?\s+(.*)$/u.exec(around(sentence.text, said)?.after ?? '');
      if (rest && !(label && lower(rest[1]!).startsWith(label))) return;
    }
    const fits = (record: LinkedRecord) => this.context.collections.has(record.collectionId);
    const [a, b] = [this.subject(from, sentence, fits), this.subject(to, sentence, fits)];
    if (!a.ids.length || !b.ids.length || (!a.exact && !b.exact)) return;
    if (!a.exact || !b.exact) {
      const [many, other] = a.exact ? [b, a.ids[0]!] : [a, b.ids[0]!];
      const ids = many.ids.filter((id) => id !== other);
      const options = ids.slice(0, GATE.options);
      if (!options.length) return;
      this.found.push({ ask: { name: (a.exact ? to : from).real, options, ...more(ids) }, ...(reasons[0] && { reason: reasons[0] }), ops: [{ op: 'link', sourceId: a.exact ? other : ASKED, targetId: a.exact ? ASKED : other, label }] });
      return;
    }
    const [sourceId, targetId] = [a.ids[0]!, b.ids[0]!];
    // "Mai has the same phone number as Linh" is about a value that both have, not about how they belong together.
    const [one, two] = [sourceId, targetId].map((id) => this.context.record(id).collectionId);
    const [start, end] = [placeOf(sentence.text, from.said), placeOf(sentence.text, to.said)];
    const middle = start < end ? sentence.text.slice(start + from.said.length, end) : sentence.text.slice(end + to.said.length, start);
    if (!command && one === two && this.context.collections.get(one!)!.fields.slice(1).some((field) => fieldNames(field).some((name) => says(middle, name)))) return;
    if (sourceId === targetId || this.found.some((item) => item.ops.some((op) => op.op === 'link' && [op.sourceId, op.targetId].sort().join() === [sourceId, targetId].sort().join()))) return;
    if (this.context.linked(sourceId, targetId, label)) { this.there = true; return; }
    if ([sourceId, targetId].some((id) => this.context.elsewhere(this.context.record(id)))) reasons.push('elsewhere');
    this.found.push({ ...(reasons[0] && { reason: reasons[0] }), ops: [{ op: 'link', sourceId, targetId, label }] });
  }

  private create(change: RawChange) {
    const title = this.typed(change.name, GATE.title);
    if (!title || isSelf(title.said)) return;
    const wanted = lower(change.field || change.value);
    const collection = [...this.context.collections.values()].find((item) => change.kind === 'task' ? item.id === 'default-tasks' : datasetNames(item).includes(wanted));
    const sentence = this.sentence(title.said);
    if (!collection || collection.id === ORGANIZATIONS || !sentence || sentence.withdrawn || !['text', 'longtext'].includes(collection.fields[0]!.type)) return;
    // The words around the title must ask for it: "add a task", "remind me". Words of the title itself say nothing.
    const place = placeOf(sentence.text, title.said);
    const colon = sentence.text.search(/[:：](?!\d)/);
    const cut = colon >= 0 && colon < place ? colon : sentence.text.slice(0, place).search(/\s[-–—]\s/);
    const over = sentence.under ?? (cut >= 0 ? sentence.text.slice(0, cut) : null);
    const head = over ?? `${sentence.text.slice(0, place)} … ${sentence.text.slice(place + title.said.length)}`;
    // Which dataset it goes to is the model's choice, and the card names it. What stands after a colon or a dash can be somebody else's
    // text, as in "I got a new email from Linh:", so there the words before it must ask for this very kind of entry.
    // After a dash the request itself can follow, as in "Hi - remind me to": it may still be somebody else's, so the card says so.
    // Under a line with a colon it is somebody else's, dash or not.
    const own = over === null || asksInto(head, collection);
    if (over === null ? !asksFor(head, collection) : !own && (sentence.under !== null || cut === colon || !asksFor(sentence.text.slice(cut, place), collection))) return;
    // "Ask if the room is free" is a fine thing to do. A question, as in "can you add a task", is a request here.
    const earlier = this.context.sentences.slice(0, this.context.sentences.indexOf(sentence));
    const hold = holdOf(sentence.text, [title.said]);
    if (hold === 'not' || holdOf(head) === 'not' || isRework(sentence.text, title.said) || isRework(head) || earlier.some(({ text }) => isRework(text))) return;
    const reasons: AskReason[] = [...(hold === 'doubt' || !own ? ['unsure' as const] : []), ...(sentence.pasted ? ['pasted' as const] : [])];
    if (!this.context.open(collection.id)) reasons.push('outside');
    const first = asTitle(title.real);
    if (this.context.existing(collection.id, first).length) { this.there = true; return; }
    const data: RecordData = { [collection.fields[0]!.key]: first };
    const due = change.kind === 'task' && change.value ? this.typed(change.value, GATE.value) : null;
    const dated = collection.fields.find(({ key, type }) => key === 'due_date' && type === 'date');
    if (due && dated) {
      const day = readValue(dated, due.said, sentence.text, this.context.today, this.context.dayFirst);
      if (day) data.due_date = day;
      else reasons.push('day');
    }
    if (this.valid(collection.id, data)) this.found.push({ ...(reasons[0] && { reason: reasons[0] }), ops: [{ op: 'create', collectionId: collection.id, data }] });
  }

  private valid(collectionId: string, data: RecordData) {
    try {
      desktopRecord(collectionId, this.context.collections.get(collectionId)!.fields, data);
      return true;
    } catch { return false; }
  }
}

const WHEN = '(?:today|yesterday|(?:this|last) \\p{L}+|\\p{L}+ (?:nay|qua|trước))';
/** "I met Mai", "This morning I spoke with Mai": nobody but the person who writes and this one. "I told dad about Mai" has another, and so has "tôi gặp bố Mai". */
const ALONE = new RegExp(`^(?:${WHEN},?\\s+)?(?:i|we|tôi|mình|tớ|chúng tôi)\\s+\\p{L}+\\s+(?:(?:chuyện\\s+)?(?:with|to|from|với|cho)\\s+)?$`, 'iu');
/** Nothing but a time after the name. "Mai hired somebody" has another. */
const WHEN_ONLY = new RegExp(`^(?:,?\\s+${WHEN})?[\\s.!]*$`, 'iu');
/** The name of a field as a model writes it: "Events: End date", "end_date". */
const plainField = (field: string) => lower(field.slice(field.lastIndexOf(':') + 1).replaceAll('_', ' '));
/** How many more have the name than a card can hold. */
const more = (ids: string[]) => ids.length > GATE.options ? { more: ids.length - GATE.options } : {};
const titleOf = (op: Extract<ChangeOp, { op: 'create' }>, context: GateContext) => String(op.data[context.collections.get(op.collectionId)!.fields[0]!.key] ?? '');
/** Something that can be somebody's name: a few words, the first with a capital, without numbers. */
const isName = (text: string) => /^\p{Lu}/u.test(text) && !/[\p{N}@/]/u.test(text) && text.split(/\s+/).length <= 5;
