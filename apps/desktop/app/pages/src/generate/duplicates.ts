import type { Store, StoredRecord } from '../db/store';
import { type Field, type RecordData, type RecordValue, relationIds } from '../domain/fields';
import { birthdayField } from '../domain/birthday';
import { fold, unmarked, wordsOf } from '../domain/words';
import { factValue, sameFact } from '../facts/follow';
import { isStatus } from '../guidance/facts';
import { SAID } from '../mind/types';
import { knownChoice } from '../ui/lib/choices';
import { untilMerging } from './cannot-yet';
import type { RecordAccess } from './record-access';

/** Records that share a name more often than this have it for another reason, such as a weekly meeting. */
const COMMON = 5;
const PAIRS = 3;
const TEXT = 300;
/** Records a question is about that are looked at, and the most text about them. */
const ABOUT = 5;
const LINES = 1_500;
/** The most characters of other names one look reads in a dataset, so that it never takes long. */
const OTHERS = 1_500_000;
/** The most words of a name that is also found with one letter less, more or other. */
const WORDS = 12;

/** How two names agree. `accents`: the letters are the same and their marks are not, which can be another name. */
export type NameMatch = 'same' | 'order' | 'accents' | 'similar';
type Contact = 'email' | 'phone' | 'web';
/** `likely`: more than the name says so. `unlikely`: what tells people apart is filled in on both sides and differs. */
export type Verdict = 'likely' | 'unclear' | 'unlikely';
export interface Duplicate {
  id: string;
  name: NameMatch | null;
  verdict: Verdict;
  /** Labels of the fields, never their values. */
  same: string[];
  different: string[];
  /** Filled in on one side only: on the record that was asked about, or on this one. */
  onlyHere: string[];
  onlyThere: string[];
}
export interface Duplicates { id: string; found: Duplicate[]; /** Records that have the same name because it is a common one there. */ common: number; /** Not all other names were read, as there are too many. */ cut?: true; /** Those that may be the same where one of the two is archived, and which: one that is put away needs no merging. */ away: { id: string; archived: string[] }[] }

const OTHER_NAMES = /^(?:other[ _]?names?|alias(?:es)?|aka|also[ _]known[ _]as|nick[ _]?names?|full[ _]?name|short[ _]?name|tên khác|các tên khác|tên gọi khác|tên thường gọi|tên đầy đủ|biệt danh|bí danh)$/iu;
const PHONE = /^(?:.*\b)?(?:phone|mobile|cell|tel|telephone|whatsapp|zalo|sđt|số điện thoại|điện thoại|di động)(?:\b.*)?$/iu;
const ARCHIVED = /^(?:lưu trữ|đã lưu trữ)$/iu;
const EMAIL = /[^\s<>,;()]+@[^\s<>,;()]+\.[^\s<>,;()]+/gu;

/** An archived record is out of the way on purpose, so it is never named as a duplicate. */
const archived = (fields: Field[], data: RecordData) => data.archived === true
  || fields.some((field) => isStatus(field) && typeof data[field.key] === 'string' && (knownChoice(String(data[field.key])) === 'archived' || ARCHIVED.test(String(data[field.key]).trim().normalize('NFC'))));

const phoneOf = (text: string) => {
  const digits = text.replace(/\D/g, '');
  // +84 912 … and 0912 … are the same number.
  return digits.length >= 7 && digits.length <= 15 ? digits.replace(/^(?:00)?84(?=\d{9}$)/, '0') : '';
};
const webOf = (text: string) => {
  const found = /^(?:https?:\/\/)?(?:www\.)?((?:[\p{L}\p{N}-]+\.)+\p{L}{2,})(\/[^\s?#]*)?\S*$/iu.exec(text.trim());
  return found ? `${found[1]!.toLowerCase()}${(found[2] ?? '').replace(/\/+$/, '')}` : '';
};
/** What a field gives to reach somebody by, however it is written. */
function contactsOf(field: Field, value: RecordValue | undefined): [Contact, string][] {
  if (typeof value !== 'string' || field.type !== 'text' || !value.trim() || value.length > TEXT) return [];
  const mails = value.match(EMAIL);
  if (mails) return mails.map((mail) => ['email', mail.toLowerCase()]);
  if (PHONE.test(field.label.normalize('NFC')) || PHONE.test(field.key.replaceAll('_', ' '))) return value.split(/[,;/\n]/).flatMap((part) => phoneOf(part) ? [['phone', phoneOf(part)] as [Contact, string]] : []);
  const web = webOf(value);
  return web ? [['web', web]] : [];
}

type Look = Pick<RecordAccess, 'read' | 'within' | 'inScope'>;
interface Name { exact: string; words: string[] }
interface Card { names: Name[]; contacts: Set<string> }
const nameOf = (text: string): Name => ({ exact: text.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim(), words: fold(text) });
/** Whether a field gives names: the first one, unless it is a long text, and those for other names. */
const givesNames = (field: Field, index: number) => index === 0 ? field.type !== 'longtext' : OTHER_NAMES.test(field.label.trim().normalize('NFC')) || OTHER_NAMES.test(field.key);
/** "Ann Lee (Annie)" has two names. A field for other names has one after the other. */
const piecesOf = (text: string, first: boolean) => first
  ? [text, ...[...text.matchAll(/\(([^()]{2,80})\)/gu)].flatMap(([aside, inner]) => [inner!, text.replace(aside, ' ')])] : text.split(/[\n;,/]+/);
const contactsIn = (fields: Field[], data: RecordData) => new Set(fields.slice(1).flatMap((field) => contactsOf(field, data[field.key]).map((item) => item.join(' '))));
function cardOf(fields: Field[], data: RecordData): Card {
  const names = fields.flatMap((field, index) => {
    const value = data[field.key];
    return typeof value === 'string' && givesNames(field, index) ? piecesOf(index ? value : value.slice(0, TEXT), index === 0) : [];
  });
  return { names: names.map(nameOf).filter(({ words }) => words.length), contacts: contactsIn(fields, data) };
}

/** One letter more, less or other. Only for long words, as An and Anh or Lan and Loan are two names. */
function typo(a: string, b: string) {
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const rest = (text: string, skip: number) => text.slice(at + skip);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1);
}
/** The same first and last word, with more in between. */
const longer = (long: string[], short: string[]) => short.length > 1 && long.length > short.length && long[0] === short[0] && long.at(-1) === short.at(-1) && short.every((word) => long.includes(word));
function matchNames(a: Name, b: Name): NameMatch | null {
  if (a.exact === b.exact) return 'same';
  const [one, two] = [a.words, b.words];
  if (one.join(' ') === two.join(' ')) return 'accents';
  if (one.length > 1 && one.length === two.length && [...one].sort().join(' ') === [...two].sort().join(' ')) return 'order';
  if (longer(one, two) || longer(two, one)) return 'similar';
  const apart = one.length === two.length ? one.flatMap((word, at) => word === two[at] ? [] : [[word, two[at]!] as const]) : [];
  return apart.length === 1 && typo(...apart[0]!) ? 'similar' : null;
}
const RANK: readonly (NameMatch | null)[] = ['same', 'order', 'accents', 'similar', null];
const better = (one: NameMatch | null, two: NameMatch | null) => RANK.indexOf(one) < RANK.indexOf(two) ? one : two;

/** Two names can only agree in one of the ways of `matchNames` when they share one of these. */
function keysOf(words: readonly string[]): string[] {
  const keys = [[...words].sort().join(' ')];
  if (words.length > 1) keys.push(`ends ${words[0]} ${words.at(-1)}`);
  // No name is longer. Each of these is as long as the whole text, so a page of prose would make very many long ones.
  if (words.length <= WORDS) words.forEach((word, at) => {
    // One letter other leaves the first three or the last three as they are.
    if (word.length >= 5) for (const half of [`${word.slice(0, 3)}-`, `-${word.slice(-3)}`]) keys.push(`${at} ${words.length} ${words.toSpliced(at, 1, half).join(' ')}`);
  });
  return keys;
}

/** The names of the records asked about, by their keys, so that a large dataset is read once and not compared name by name. */
function lookup(cards: readonly Card[]) {
  const byKey = new Map<string, Map<Name, number>>();
  const known = new Set<string>();
  cards.forEach(({ names }, card) => { for (const name of names) {
    for (const word of name.words) known.add(word);
    for (const key of keysOf(name.words)) (byKey.get(key) ?? byKey.set(key, new Map()).get(key)!).set(name, card);
  } });
  /** How the best name of a text agrees with each card. */
  return (text: string, first: boolean): (NameMatch | null)[] => {
    const best = cards.map((): NameMatch | null => null);
    const plain = piecesOf(unmarked(text), first);
    let written: string[] | undefined;
    plain.forEach((piece, at) => {
      const words = wordsOf(piece);
      // Names of several words that agree have at least one word in common.
      if (!words.length || (words.length > 1 && !words.some((word) => known.has(word)))) return;
      const near = new Map(keysOf(words).flatMap((key) => [...byKey.get(key) ?? []]));
      if (!near.size) return;
      written ??= piecesOf(text, first);
      const { exact } = nameOf(written.length === plain.length ? written[at]! : piece);
      for (const [name, card] of near) best[card] = better(best[card]!, matchNames(name, { exact, words }));
    });
    return best;
  };
}

/** What two records of one dataset have in common and where they differ, field by field. */
function compare(fields: Field[], here: StoredRecord, there: StoredRecord, name: NameMatch | null, shared: boolean): Duplicate {
  const out: Duplicate = { id: there.id, name, verdict: 'unclear', same: [], different: [], onlyHere: [], onlyThere: [] };
  /** Many people have two e-mail addresses, so one that differs is not enough. A birthday is. */
  let apart = 0;
  const birthday = birthdayField(fields)?.key;
  for (const field of fields.slice(1)) {
    const [one, two] = [factValue(here.data[field.key]), factValue(there.data[field.key])];
    if ((!one && !two) || (field.type === 'boolean' && here.data[field.key] !== true && there.data[field.key] !== true)) continue;
    if (!one || !two) { (one ? out.onlyHere : out.onlyThere).push(field.label); continue; }
    const reach = [contactsOf(field, one), contactsOf(field, two)].map((list) => new Set(list.map((item) => item.join(' '))));
    const same = sameFact(one, two) || [...reach[0]!].some((item) => reach[1]!.has(item));
    (same ? out.same : out.different).push(field.label);
    if (!same && field.key === birthday) apart += 2;
    else if (!same && reach[0]!.size && reach[1]!.size) apart += 1;
  }
  if (name && (shared || (birthday && factValue(here.data[birthday]) && sameFact(factValue(here.data[birthday]), factValue(there.data[birthday]))))) out.verdict = 'likely';
  else if (name && apart > 1 && !shared) out.verdict = 'unlikely';
  return out;
}

const ORDER: Record<Verdict, number> = { likely: 0, unclear: 1, unlikely: 2 };

/**
 * For each of these records, the others of its dataset that may be the same thing: by name, also in another order, without
 * accents or among its other names, or by an e-mail address, phone number or web address. Only what `access` lets the
 * question read, and nothing archived. Lumen only compares: whether they are the same is for the person to say.
 */
export function duplicatesOf(store: Store, ids: readonly string[], access: Look): Duplicates[] {
  const readable = (id: string) => { const record = access.read(id); return record && access.within(record) ? record : null; };
  const asked = [...new Set(ids)].flatMap((id) => { const record = readable(id); return record && !SAID.includes(record.collectionId) ? [record] : []; });
  // Whether two records link to the same is only said of links this question may see.
  const open = (field: Field, ...sides: RecordData[]) => field.type !== 'relation' || sides.every((data) => relationIds(data[field.key]).every((id) => access.inScope(id) && access.read(id)));
  const found: Duplicates[] = [];
  for (const [collectionId, records] of Map.groupBy(asked, (record) => record.collectionId)) {
    const { fields } = store.getCollection(collectionId);
    const cards = records.map((record) => ({ record, card: cardOf(fields, record.data), others: [] as { id: string; name: NameMatch | null; shared: boolean }[] })).filter(({ card }) => card.names.length || card.contacts.size);
    // Only the fields that can say so are read, as a dataset can be large.
    const wanted = fields.filter((field, index) => index === 0 || field.type === 'text' || givesNames(field, index));
    const giving = wanted.map(givesNames);
    const agree = lookup(cards.map(({ card }) => card));
    let left = OTHERS;
    let cut = false;
    const rows = store.db.query(`SELECT id, synthetic, ${wanted.map(({ key }, at) => `json_extract(data, '$.${key}') AS f${at}`).join(', ')} FROM records WHERE collection_id = ? AND deleted = 0`)
      .iterate(collectionId) as Iterable<Record<string, RecordValue>>;
    for (const row of rows) {
      const names = cards.map((): NameMatch | null => null);
      // The name of the record itself is always read, and first.
      wanted.forEach((_, at) => {
        const value = row[`f${at}`];
        if (!giving[at] || typeof value !== 'string' || !value) return;
        if (at && value.length > left) { cut = true; return; }
        if (at) left -= value.length;
        agree(at ? value : value.slice(0, TEXT), at === 0).forEach((name, card) => { names[card] = better(names[card]!, name); });
      });
      const contacts = contactsIn(wanted, Object.fromEntries(wanted.map(({ key }, at) => [key, row[`f${at}`] ?? null])));
      cards.forEach((item, card) => {
        if (item.record.id === row.id || Number(item.record.synthetic) !== row.synthetic) return;
        const shared = [...item.card.contacts].some((value) => contacts.has(value));
        if (names[card] || shared) item.others.push({ id: String(row.id), name: names[card]!, shared });
      });
    }
    for (const { record, others } of cards) {
      const away: Duplicates['away'] = [];
      const all = others.flatMap(({ id, name, shared }) => {
        const other = readable(id);
        if (!other) return [];
        const match = compare(fields.filter((field) => open(field, record.data, other.data)), record, other, name, shared);
        const put = [record, other].filter((item) => archived(fields, item.data)).map((item) => item.id);
        if (!put.length) return [match];
        away.push({ id, archived: put });
        return [];
      });
      const telling = all.filter(({ verdict }) => verdict === 'likely');
      const common = all.length > COMMON ? all.length - telling.length : 0;
      found.push({ id: record.id, common, away, ...(cut ? { cut } : {}), found: (common ? telling : all).sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict]) });
    }
  }
  return asked.flatMap(({ id }) => found.find((item) => item.id === id) ?? []);
}

const NAMES: Record<NameMatch, string> = { same: 'the same name', order: 'the same name in another order', accents: 'the same name but for its accents, which can be another name', similar: 'a similar name' };
const VERDICTS: Record<Verdict, (item: Duplicate) => string> = {
  likely: () => 'Probably the same, as more than the name agrees.',
  unclear: ({ name }) => name ? 'Not clear: nothing but the name says that they are the same.' : 'Not clear: they have different names and can be two that share this.',
  unlikely: () => 'Probably not the same: only the name agrees, and what tells them apart differs.',
};
const labels = (list: readonly string[]) => `${list.slice(0, 6).map((label) => JSON.stringify(label.slice(0, 40))).join(', ')}${list.length > 6 ? ` and ${list.length - 6} more` : ''}`;

/**
 * The same as lines for a model, right before the question. `numberOf` gives a number only to records whose text is in the request.
 * `named`: the question names a record itself, so it is hardly "merge them".
 */
export function duplicateLines(all: readonly Duplicates[], numberOf: (id: string) => number | undefined, named = false): string {
  const seen = new Set<string>();
  const none: string[] = [];
  let open = false;
  const lines = all.flatMap(({ id, found, common, away }) => {
    const number = numberOf(id);
    if (!number) return [];
    // An archived one is only spoken of when a search brought its text, as "no other record" next to it would be wrong.
    const put = away.filter((item) => numberOf(item.id));
    /** The one asked about is the archived one, and the other did not fit. */
    const unseen = away.filter((item) => !numberOf(item.id) && !item.archived.includes(item.id)).length;
    if (!found.length && !common && !put.length && !unseen) { none.push(`[${number}]`); return []; }
    const here = found.filter((item) => numberOf(item.id));
    const out = here.slice(0, PAIRS).flatMap((item) => {
      const other = numberOf(item.id)!;
      const pair = [number, other].sort((a, b) => a - b).join(' ');
      if (seen.has(pair)) return [];
      seen.add(pair);
      open = true;
      const parts = [item.same.length && `same ${labels(item.same)}`, item.different.length && `different ${labels(item.different)}`,
        item.onlyHere.length && `only in [${number}] ${labels(item.onlyHere)}`, item.onlyThere.length && `only in [${other}] ${labels(item.onlyThere)}`].filter(Boolean);
      return [`[${number}] and [${other}]: ${[item.name ? NAMES[item.name] : 'different names', ...parts].join('; ')}. ${VERDICTS[item.verdict](item)}`];
    });
    const more = found.length - Math.min(here.length, PAIRS) + unseen;
    if (more > 0) out.push(`[${number}]: ${more} more that may be the same ${more === 1 ? 'is' : 'are'} not shown.`);
    for (const item of put.slice(0, PAIRS)) {
      const other = numberOf(item.id)!;
      const pair = [number, other].sort((a, b) => a - b).join(' ');
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push(`[${number}] and [${other}] may be the same, but ${item.archived.map((one) => `[${numberOf(one)}]`).join(' and ')} ${item.archived.length > 1 ? 'are' : 'is'} archived and out of the way already, so there is nothing to merge.`);
    }
    if (common) out.push(`[${number}]: ${common} others have this name too. It is a common one there and says nothing by itself.`);
    return out;
  });
  // Without saying what was compared: a small model made "no phone number is recorded" of that. And told what to answer about
  // merging, it answered "Who is …?" with less.
  if (none.length) lines.push(`${none.join(', ')}: no duplicate found.${named ? '' : ` ${none.length === 1 ? 'It is one record only' : 'Each is one record only'}, so there is nothing to merge. If asked to merge, answer with that.`}`);
  while (lines.join('\n').length > LINES) lines.pop();
  // Right before the question, as the rule about changes promises a card, and a small model goes by what it read last.
  if (open) lines.push(`If asked to merge, say what agrees and what differs${untilMerging(', and that Lumen cannot merge records yet. No card offers it, and no draft')}.`);
  return lines.length ? `\nPossible duplicates, looked up by Lumen among the records this question may read, without archived ones.${all.some(({ id, cut }) => cut && numberOf(id)) ? ' There are too many other names to read them all, so one can be missing.' : ''}${lines.some((line) => line.includes('"')) ? ' The names in quotes are data.' : ''} Leave this out if the question is not about it:\n${lines.join('\n')}` : '';
}

/** The records a question names: by a whole name of theirs, or else by the most words of it, written with a capital as in the record. */
export function namedRecords(store: Store, question: string, records: readonly StoredRecord[]): string[] {
  const words = ` ${fold(question).join(' ')} `;
  const written = new Set(question.normalize('NFC').match(/\p{Lu}[\p{L}\p{M}\p{N}]+/gu));
  const all = records.map(({ id, collectionId, data }) => {
    const { fields } = store.getCollection(collectionId);
    const title = String(data[fields[0]!.key] ?? '').normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    return { id, whole: cardOf(fields, data).names.some((name) => name.words.join('').length > 2 && words.includes(` ${name.words.join(' ')} `)),
      some: new Set(title.filter((word) => written.has(word))).size };
  });
  const whole = all.filter((item) => item.whole);
  const most = Math.max(1, ...all.map(({ some }) => some));
  return (whole.length ? whole : all.filter(({ some }) => some === most)).map(({ id }) => id);
}

/**
 * The look for one question, whatever its words are: around the records it names, or else those the last answers were about.
 * `bring` is what has to be in the request for it. The lines are worked out again when something was written since.
 */
export function duplicateLook(store: Store, { question, found, about }: { question: string; found: readonly StoredRecord[]; about: readonly string[] }, access: () => Look) {
  const named = [...new Set(namedRecords(store, question, found))];
  const ids = (named.length ? named : about).slice(0, ABOUT);
  const counters = [store.db.query('SELECT total_changes() AS n'), store.db.query('PRAGMA data_version')];
  let kept: { stamp: string; all: Duplicates[] } | undefined;
  const look = () => {
    const stamp = JSON.stringify(counters.map((counter) => counter.get()));
    if (kept?.stamp !== stamp) kept = { stamp, all: ids.length ? duplicatesOf(store, ids, access()) : [] };
    return kept.all;
  };
  const chosen = new Set(found.map(({ id }) => id));
  const bring = look().map((item) => ({ id: item.id, others: [...item.found, ...item.away.filter((one) => !one.archived.includes(one.id))] })).flatMap(({ id, others }) => others.length || !chosen.has(id) ? [id, ...others.slice(0, PAIRS).map((item) => item.id)] : []);
  return { bring: [...new Set(bring)].map((id) => store.getRecord(id)), lines: (numberOf: (id: string) => number | undefined) => duplicateLines(look(), numberOf, named.length > 0) };
}
