import type { StoredRecord } from '../db/store';
import type { Field, RecordValue } from '../domain/fields';
import { sameValue } from '../domain/fields';
import { normalized } from '../domain/unicode';
import type { PlanStep } from '../plan-card/types';
import { plain, understood } from '../plan-card/sure';
import type { Reading } from './reader';
import type { ChangeOp, ChangePayload } from './types';
import { escape, fieldNames, isWorksAt, lower, placeOf, says, type Sentence, tidy, withoutQuotes } from './words';

/** The setting that lets a small, certain change be saved without a press. Without a value, the build decides. */
export const AT_ONCE_SETTING = 'chat.changesAtOnce';

const listed = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'giu');
/**
 * Words that a message can have besides names and values without saying anything more. Any other word that is not a part of the
 * change can be something that both readings missed, such as the end of a title or "at the office". This list and the next
 * only ever stop a change from being saved at once. It waits on its card then, as every change did before.
 */
const FILLS = listed(["the|a|an|and|to|of|for|with|from|on|in|at|by|as|into|is|are|be|has|have|had|got|gets?|it|its|this|that|he|she|they|his|her|him|their|them|my|me|i|we|our|you|your|now|new|just|then|so|also|too|please|ok|okay|thanks|thank you|can|could|would|should|must|will|hey|hi|lumen",
  "add|put|create|make|set|change|update|enter|save|write|note|remind|remember|connect|link|mark|tick|check off|close|finish|finished|done|complete|completed|due|called|named",
  'của|là|bây giờ|hiện giờ|hiện nay|nay|giờ|mới|vào|với|và|cho|ở|có|thì|đã|vừa|hãy|giúp|giùm|hộ|mình|tôi|em|anh|chị|bạn|cô|ông|bà|ấy|nhé|nha|ạ|đi|một|rồi|được|vui lòng|làm ơn|cảm ơn|cũng',
  'thêm|tạo|đặt|đổi|sửa|cập nhật|ghi|lưu|thành|sang|nhắc|nhớ|kết nối|liên kết|đánh dấu|xong|hoàn thành|hoàn tất|tên|vào ngày|ngày|trước|lúc|hạn'].join('|'));
/** Words that leave it open or put it off: "that must be her phone", "remind me to change it", "the rent goes up by 50". Only a new task can be something that is still to be done. */
const NOT_NOW = listed("must|should|may|might|remind|remember|by|get|gets|(?:can|could|would|will)(?!\\s+you(?![\\p{L}\\p{N}]))|(?:is|are|be|has|have|had|got)\\s+to|nhắc|nhớ");
/** What can come after a title that ends the message. Any other small word can be the end of the title: "call her", "log in". */
const CLOSING = listed('please|ok|okay|thanks|thank you|too|(?:giúp|giùm|hộ|cho)?\\s*(?:mình|tôi)|giúp|giùm|hộ|nhé|nha|ạ|đi|vui lòng|làm ơn|cảm ơn|cũng|với');
const SOMEBODY = listed('it|this|that|he|she|they|his|her|him|their|them|my|me|i|we|our|your|(?<!thank )you|em|anh|chị|bạn|cô|ông|bà|ấy');
const BEFORE_TITLE = listed('a|an|the|my|our|mình|tôi|em|anh|chị|là|nhớ|hãy|giúp|giùm|hộ');
/** What may be left between the words of a message. Any other sign can say something: "~1200", "+ 50", a crossed out line, a thumb that points down. */
const SIGNS = /^[\s.,:;!?'’]*$/u;
/** A number as it stands, without a unit or a sign that would be lost. */
const NUMBER = /^-?\d[\d.,\s]*$/;
/** Words after which a value can be one more instead of another one: "Mai also has 555 0144", "her mobile is 555 0144". */
const ONE_MORE = listed('add|adds|added|put|also|too|mobile|cell|cell phone|cellphone|thêm|cũng|di động');
/** Several values in one field: two phone numbers with something between them. */
const SEVERAL = /[,;/|\n&+]\s*\S|\s(?:and|or|và|hoặc)\s/iu;
/** Fields that are more than their value. A workplace is a connection too, and another record can be behind it. */
const MORE_BEHIND = new Set(['organisation', 'repeat']);

export interface Moment {
  /** The message, and whether the person wrote it as a whole and saw it before it was sent. */
  message: string;
  typed: boolean;
  sentences: readonly Sentence[];
  /** What the parts of the change are called: its records, fields and dataset. */
  called: readonly string[];
  /** Folded words that only name something here, for a language that Lumen does not know a "not" in. */
  names: ReadonlySet<string>;
  reading: Reading;
  record: (id: string) => StoredRecord;
  field: (collectionId: string, key: string) => Field | undefined;
  /** The field that names an entry of this dataset. */
  title: (collectionId: string) => string | undefined;
  /** Whether something in Lumen has this name. */
  titled: (value: string) => boolean;
}

/**
 * Whether a change may be saved without a press: one change, in the person's own words of this message, about records that are
 * certain, with nothing open and nothing lost that the history would not have. `judge` found it, so name and value stand in
 * the message. Everything here can only say no.
 */
export function atOnce({ ops, reason, ask, days }: ChangePayload, moment: Moment): boolean {
  if (reason || ask || days) return false;
  const { message, typed, sentences, names, reading } = moment;
  // A yes, a quote, a "not", an "if", a question or a text from somewhere else: somebody looks at it first.
  if (reading.agrees || !sentences.length || sentences.some(({ hold, after, under, withdrawn, pasted }) => hold || after || under !== null || withdrawn || pasted)) return false;
  if (!plain(message, typed) || !understood(message, names) || withoutQuotes(normalized(message)) !== normalized(message)) return false;
  const [op] = ops;
  if (!op || ops.length !== 1 || !whole(op, reading) || !everyWord(moment)) return false;
  if (op.op === 'link') return !isWorksAt(op.label);
  if (op.op === 'create') return wholeTitle(moment) && !moment.titled(reading.changes[0]!.name) && Object.entries(op.data).every(([key, value]) => key === moment.title(op.collectionId) || plainPart(op.collectionId, key, value, moment));
  return op.fields.every((field, index) => (index > 0 && field.key === 'end_date') || clear(op.recordId, field.key, field.before, field.after, moment));
}

/** Nothing that the reading listed is missing from the change. */
function whole(op: ChangeOp, { changes }: Reading) {
  if (op.op !== 'create') return changes.length === 1 && (op.op !== 'set' || op.fields.length === 1 || (op.fields.length === 2 && op.fields[0]!.key === 'start_date' && op.fields[1]!.key === 'end_date'));
  const values = changes.filter(({ kind }) => kind === 'field').length;
  return changes.length === values + 1 && changes[0]!.state === 'new' && values < Object.keys(op.data).length;
}

/** Nothing in the message is left once the change and the words around it are taken out. */
function everyWord({ message, called, reading }: Moment) {
  const phrases = [...reading.changes.flatMap(({ name, field, value }) => [name, field, value]), ...called].map(lower).filter(Boolean).sort((a, b) => b.length - a.length);
  const rest = phrases.reduce((text, phrase) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase)}(?![\\p{L}\\p{N}])`, 'gu'), ' '), lower(message)).replace(/(?<=\s|^)['’]s(?![\p{L}\p{N}])/gu, ' ');
  return (reading.changes[0]?.kind === 'task' || rest.search(NOT_NOW) < 0) && SIGNS.test(rest.replace(FILLS, ' '));
}

/** The small words beside the title of a new entry are not a part of it that both readings left out. */
function wholeTitle({ message, called, reading: { changes: [entry, ...parts] } }: Moment) {
  const [text, title] = [lower(message), lower(entry!.name)];
  const at = placeOf(text, title);
  if (at < 0) return false;
  const others = [...parts.flatMap(({ field, value }) => [field, value]), entry!.value, ...called].map(lower).filter((part) => part && part !== title).sort((a, b) => b.length - a.length);
  const marked = (words: string) => others.reduce((left, part) => left.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(part)}(?![\\p{L}\\p{N}])`, 'gu'), ' | '), words);
  const [head, tail] = [marked(text.slice(0, at)), marked(text.slice(at + title.length))];
  // "Remind me to save the date" with the title "date".
  const lead = /(?<!\p{L})(?:to|nhắc|nhớ)(?!\p{L})(?!.*(?<!\p{L})to(?!\p{L}))(.*)$/u.exec(head)?.[1] ?? '';
  if (/\p{L}/u.test(lead.replace(BEFORE_TITLE, ' '))) return false;
  const [next, ...more] = tail.split('|');
  return more.length ? /^\s*[.,:;!]/.test(next!) || next!.search(SOMEBODY) < 0 : !/\p{L}/u.test(next!.replace(CLOSING, ' '));
}

/**
 * A value that is nothing but itself. "Connect Linh with Bao" can be read as a text field of Linh that says "Bao". A name is
 * the value of a field only when the message names that field.
 */
function plainPart(collectionId: string, key: string, value: RecordValue, { message, field, titled, reading }: Moment) {
  const own = field(collectionId, key);
  if (!own || own.type === 'relation' || MORE_BEHIND.has(key)) return false;
  if (typeof value === 'number' && !reading.changes.some((change) => change.kind === 'field' && NUMBER.test(tidy(change.value)))) return false;
  return typeof value !== 'string' || !['text', 'longtext'].includes(own.type) || !titled(value) || fieldNames(own).some((name) => says(message, name));
}

/** A field that holds one value, which the new one takes the place of. The old one stays in the history of the record. */
function clear(recordId: string, key: string, before: RecordValue, after: RecordValue, moment: Moment) {
  const { message, record, field } = moment;
  const { data, collectionId } = record(recordId);
  const type = field(collectionId, key)?.type;
  if (!type || type === 'longtext' || !plainPart(collectionId, key, after, moment) || after === null || after === '') return false;
  // A repeating task that is done goes on to its next day, which nobody said.
  if (['done', 'status'].includes(key) && data.repeat) return false;
  if (before === null || before === '') return true;
  return message.search(ONE_MORE) < 0 && ![before, after].some((value) => typeof value === 'string' && type === 'text' && SEVERAL.test(value));
}

const equal = (a: RecordValue | undefined, b: RecordValue | undefined) => sameValue(a, b) || (typeof a === 'string' && typeof b === 'string' && lower(a) === lower(b));
/**
 * Whether a plan says exactly the same as the one change that the stricter reading found. They are two requests that do not
 * know of each other, so a title that one of them cut short, or a value that only one of them saw, does not get through.
 */
export function agree({ ops: [op, ...rest] }: ChangePayload, steps: readonly PlanStep[]): boolean {
  if (!op || rest.length || steps.some(({ unsure, of, origin }) => unsure || of || origin)) return false;
  if (op.op === 'set') return steps.length === op.fields.length && op.fields.every(({ key, after }) => steps.some((step) => step.do === 'edit' && !step.source && step.recordId === op.recordId && step.field === key && equal(step.after, after)));
  const [step] = steps;
  if (!step || steps.length !== 1) return false;
  // With a word, who comes first is a part of what was said: "Mai is the mother of Linh".
  const ends = (one: string, two: string) => (op.op === 'link' && op.label ? [one, two] : [one, two].sort()).join();
  if (op.op === 'link') return step.do === 'connect' && ends(op.sourceId, op.targetId) === ends(step.from, step.to) && lower(op.label) === lower(step.label);
  return step.do === 'add' && !step.sources && step.collectionId === op.collectionId && [...new Set([...Object.keys(op.data), ...Object.keys(step.data)])].every((key) => equal(op.data[key], step.data[key]));
}
