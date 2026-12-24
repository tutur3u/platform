import { chatTurns, givenOf, idsOf } from '../chat/given';
import type { ActivityStep } from '../chat/types';
import { dayWord, numbersOf } from '../chat/quotes';
import type { Store } from '../db/store';
import { type RecordValue, relationIds } from '../domain/fields';
import { fold } from '../domain/words';
import type { EarlierTurn } from '../generate/conversation';
import { storedVersions } from '../generate/conversation-versions';
import { daysIn } from '../generate/old-values';

/** A text that went along with a question. `id` is the record it stands in, and `said` marks what the person wrote. */
interface Source { text: string; id?: string; said?: true; /** When it was written, for days such as "tomorrow". */ at: number }
/** `complete`: all of it is known and can still be read. */
export interface Sent { complete: boolean; sources: readonly Source[] }

/** The steps an answer can have been made with. A new kind has to be named here, and until then nobody knows what it read. */
const KNOWN: Record<ActivityStep['kind'], true> = { history: true, shortened: true, search: true, words: true, context: true, links: true, left: true, belongs: true, facts: true, outline: true, recall: true, profile: true, memories: true, chats: true, answer: true, citations: true, complete: true };

/** The records and files that went along with one question, those the answer cites first. */
const recordsWith = ({ sources, activity }: Pick<EarlierTurn, 'sources' | 'activity'>) => {
  const [given, recalled, page] = [givenOf(activity), activity?.recalled, activity?.page];
  return [...sources.map((source) => source.id), ...idsOf(page?.records), ...given?.records.map((record) => record.id) ?? [], ...given?.named ?? [], ...idsOf(page?.linked), ...idsOf(recalled?.records), ...idsOf(recalled?.about)];
};
/** What the last of these answers had read, its own records first. */
export const readFor = (turns: readonly Pick<EarlierTurn, 'sources' | 'activity'>[]) => [...new Set(turns.toReversed().flatMap(recordsWith))];

/**
 * Everything an answer can have repeated: what was sent for it and for the answers before it, by the lists that were kept
 * with them. Those hold ids only, so the texts are read from the stored versions, every one a record ever had. An answer
 * can also repeat an earlier one, so all turns of the chat count, and those of older chats that went along.
 */
export function sentFor(store: Store, turns: readonly EarlierTurn[]): Sent {
  const versions = storedVersions(store, true);
  const sources: Source[] = [];
  const [ids, memories, visited] = [new Set<string>(), new Map<string, number>(), new Set<string>()];
  let complete = turns.length > 0;
  const visit = (list: readonly EarlierTurn[]) => {
    for (const turn of list) {
      if (visited.has(turn.id)) continue;
      visited.add(turn.id);
      const { activity, createdAt: at } = turn;
      const [given, recalled, page] = [givenOf(activity), activity?.recalled, activity?.page];
      // What stands in a picture that a model looked at, in a file it got as it is or on a page of the web, is in no text here.
      if (!given || !activity || activity.unread || activity.held || activity.web || page?.erased || page?.seen || page?.whole || !Array.isArray(activity.steps) || activity.steps.some(({ kind }) => !Object.hasOwn(KNOWN, kind))) complete = false;
      for (const id of recordsWith(turn)) ids.add(id);
      sources.push({ text: turn.question, said: true, at });
      // The words a list was filtered by.
      if (page?.asked) sources.push({ text: JSON.stringify(page.asked), at });
      const saved = idsOf(recalled?.saved);
      for (const id of saved) memories.set(id, Math.min(at, memories.get(id) ?? at));
      if ((recalled?.memories ?? 0) > saved.length || (recalled?.profile && !Array.isArray(recalled.about))) complete = false;
      for (const older of recalled?.chats ?? []) {
        const all = chatTurns(store, older.chat);
        const last = all.findIndex(({ id }) => id === older.turn);
        if (last < 0) complete = false;
        visit(all.slice(0, last + 1));
      }
    }
  };
  visit(turns);
  const since = turns[0]?.createdAt ?? 0;
  const linked = new Set<string>();
  const now = Date.now();
  for (const id of ids) {
    if (!versions.exists(id)) { complete = false; continue; }
    for (const text of versions.ever(id)) sources.push({ text, id, at: now });
    try {
      const { collectionId } = store.db.query('SELECT collection_id AS collectionId FROM records WHERE id = ?').get(id) as { collectionId: string };
      const relations = versions.relations(collectionId);
      if (relations.length) for (const data of versions.since(id, 0)) for (const { key } of relations) for (const other of relationIds(data[key])) linked.add(other);
    } catch { complete = false; }
  }
  // The name of a linked record stands in the record that links to it.
  for (const id of linked) if (!ids.has(id)) for (const text of versions.names(id)) sources.push({ text, id, at: now });
  // What connections between them are and were called.
  const all = JSON.stringify([...ids]);
  const between = 'label != \'\' AND source_id IN (SELECT value FROM json_each(?1)) AND target_id IN (SELECT value FROM json_each(?1))';
  for (const { id, text } of store.db.query(`SELECT source_id AS id, label AS text FROM record_relationships WHERE ${between} UNION SELECT source_id, label FROM link_versions WHERE ${between}`).all(all) as { id: string; text: string }[]) sources.push({ text, id, at: now });
  // Saved entries of the person. Which of them a chat used is only kept for memories, so all of them count.
  const entries = store.db.query('SELECT id, kind, title, body, updated_at AS changed FROM studio_entries').all() as { id: string; kind: string; title: string; body: string; changed: number }[];
  for (const { id, kind, title, body, changed } of entries) {
    sources.push({ text: title, at: changed }, { text: body, at: changed });
    if (changed > (kind === 'memory' ? memories.get(id) ?? Infinity : since)) complete = false;
    memories.delete(id);
  }
  if (memories.size) complete = false;
  for (const { name } of store.listCollections()) sources.push({ text: name, at: now });
  return { complete, sources };
}

/** `quote`: a source has these words or this value. `near`: it has all of the words apart from each other, or a number of them. `ids`: the records that is in, as far as it is one. */
export interface Taken { how: 'quote' | 'near' | null; ids: string[]; said: boolean }

/** A number is the same however it is written: 98765, 98.765 and 98,765.00. */
const RUN = /\d+(?:[.,'’\s]\d+)*/g;
function amounts(text: string): Set<number> {
  const found = new Set<number>();
  for (const [run] of text.matchAll(RUN)) {
    found.add(Number(run.replace(/\D/g, '')));
    const [, whole, part] = /^(.*)[.,](\d+)$/s.exec(run) ?? [];
    if (whole && part) found.add(Number(`${whole.replace(/\D/g, '')}.${part}`));
    for (const each of run.split(/\s+/)) if (each !== run) found.add(Number(each.replace(/\D/g, '')));
  }
  return found;
}
/** Every day a text can name, in any year: in words, as 2027-01-14, and as 14/01 or 1/14. */
function daysOf(text: string, at: number): Set<string> {
  const two = (value: string) => value.padStart(2, '0');
  const days = new Set([...daysIn(text, at), ...[...text.matchAll(/\d{4}-\d{2}-\d{2}/g)].map(([day]) => dayWord(day))]);
  for (const [, a, b] of text.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})(?!\d)/g)) { days.add(`@${two(a!)}-${two(b!)}`); days.add(`@${two(b!)}-${two(a!)}`); }
  for (const [, , a, b] of text.matchAll(/(?<!\d)(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/g)) days.add(`@${two(a!)}-${two(b!)}`);
  return days;
}
/** Words that stand this close belong together. In a long file any few words stand somewhere. */
const NEAR = 40;
/** A year says nothing by itself, and neither does a number of one digit. */
const telling = (word: string) => /^\d{2,}$/.test(word) && !/^(?:19|20)\d{2}$/.test(word);

/** Looks for the words of an answer in what was sent for it. Each text is taken apart once. */
export function tracer(sent: () => Sent) {
  let ready: { complete: boolean; texts: (Source & { words: string[]; all: Set<string>; numbers?: Set<string>; amounts?: Set<number>; days?: Set<string> })[] } | undefined;
  const read = () => { if (!ready) { const { complete, sources } = sent(); ready = { complete, texts: sources.map((source) => { const words = fold(source.text); return { ...source, words, all: new Set(words) }; }) }; } return ready; };
  return {
    get complete() { return read().complete; },
    /** `value` is what was read from the words, when they are a number or a day. */
    find(said: string, value: RecordValue = null): Taken {
      const wanted = fold(said);
      const sorted = wanted.toSorted().join(' ');
      const figure = !/\p{L}/u.test(said) ? said.replace(/\D/g, '') : '';
      const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayWord(value) : null;
      // A phone number counts as a whole. In a title, a number is what stays when the words around it are said in another way.
      const numbers = figure ? [] : wanted.filter(telling);
      const hits: { how: 'quote' | 'near'; source: Source }[] = [];
      for (const source of read().texts) {
        const { words, all, text, at } = source;
        const whole = wanted.length > 0 && wanted.every((word) => all.has(word));
        const spelled = whole && words.some((_, place) => words.slice(place, place + wanted.length).toSorted().join(' ') === sorted || follows(words, wanted, place));
        const digits = () => source.numbers ??= new Set([...numbersOf(text), ...words.filter((word) => /^\d+$/.test(word))]);
        // +84 912 … and 0912 … are one number.
        const dialled = () => figure.length >= 4 && (digits().has(figure) || (figure.length >= 9 && [...digits()].some((number) => number.length >= 9 && number.slice(-8) === figure.slice(-8))));
        const same = typeof value === 'number' ? (source.amounts ??= amounts(text)).has(value) : day ? (source.days ??= daysOf(text, at)).has(day) : dialled();
        // A small number is in many texts, and nobody can tell which one was meant.
        if (typeof value === 'number' && value < 1_000 ? false : same || spelled) hits.push({ how: 'quote', source });
        else if (same || spelled || (whole && close(words, wanted)) || numbers.some((number) => digits().has(number))) hits.push({ how: 'near', source });
      }
      const how = hits.some((hit) => hit.how === 'quote') ? 'quote' : hits.length ? 'near' : null;
      const from = hits.filter((hit) => hit.how === how).map(({ source }) => source);
      return { how, ids: [...new Set(from.flatMap(({ id }) => id ?? []))], said: how === 'quote' && from.every((source) => source.said) };
    },
  };
}
export type Tracer = ReturnType<typeof tracer>;

/** Whether the words stand there in their order from this place on, with at most two others between each. */
function follows(there: readonly string[], wanted: readonly string[], start: number) {
  let at = start;
  return wanted.every((word, index) => {
    const found = there.indexOf(word, at);
    const fits = found >= 0 && found - at <= (index ? 2 : 0);
    at = found + 1;
    return fits;
  });
}
const close = (there: readonly string[], wanted: readonly string[]) => {
  for (let start = 0; start < Math.max(1, there.length - NEAR); start += NEAR / 2) { const part = new Set(there.slice(start, start + NEAR * 2)); if (wanted.every((word) => part.has(word))) return true; }
  return false;
};
