import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import { plainWords } from '../find/match';
import { quotes, wordsOf } from './quotes';
import type { ChatActivity, ChatTurn } from './types';

/**
 * One record as it was sent with a question. Never its text: it is written again from the stored version for each later
 * question, so a record that was deleted or may not be read any more cannot come back through an old answer.
 */
export interface GivenRecord {
  id: string;
  /** The stored version that was sent. */
  version: number;
  /** The record whose link led to it. */
  from?: string;
  /** Which part was sent, when not all of it: where it starts and ends, and which heading it stands under. */
  part?: [start: number, end: number, heading: number];
  /** How many of its facts, those that belong together as one, and changes were sent. Left out for all of them. */
  facts?: number;
  changes?: number;
  /** The question named a time, so its facts say what held then. */
  dated?: true;
  /** Only the page behind the window or a lookup of the model brought it. It then names no linked record from outside the datasets of the chat. */
  page?: true;
}

/** What one question added to the conversation. */
export interface Given {
  /** The moment of the question, by the clock its dates were read with. */
  at: number;
  /** When its newest connection between records was made. Later ones belong to later questions. */
  edges: number;
  /** How many connections had room. Left out for all of them. */
  connections?: number;
  /** The only datasets whose records could be sent or named. Left out when links were followed out of them, and in older notes. */
  within?: string[];
  /** The datasets outside of the chat's limits that something was tagged from, now or before. Only that chat may have the answer again, as long as `limits` are its own. */
  tagged?: string[];
  /** Stands for what the chat was limited to. Empty once that has changed. */
  limits?: string;
  /** The language of the few words Lumen adds to facts, which is that of the question. */
  language?: 'en' | 'vi';
  records: GivenRecord[];
  /** Records that only stood in the list of dates. They have a number and no text. */
  named: string[];
  /** The first turn that is sent with its records, null for this one. The ones before it go in a short form. */
  start: string | null;
  /** The first of those that keeps its place as a question and an answer, and the first one that is told at all. */
  kept?: string;
  told?: string;
}

/** Older chats, memories and the profile that went along with a question. The chats are kept as ids and named when shown. */
export interface Recalled {
  profile?: true;
  memories?: number;
  chats?: { chat: string; turn: string }[];
  /** The records those older answers can rest on, so that this one goes with them also when the older chat is gone. Only ids. */
  records?: string[];
  /** The records the lines about the user came from, and the organizations named with a record, also behind the older answers. The chat itself may be about others. Only ids. */
  about?: string[];
  /** The memories in the request, also those behind the older answers. Only ids. */
  saved?: string[];
}
/** A list of ids that was kept with an answer. A damaged one is empty. */
export const idsOf = (list: unknown): string[] => Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];

/** The turns of a chat as they are stored, oldest first. */
export function chatTurns(store: Store, chat: string): Pick<ChatTurn, 'id' | 'question' | 'answer' | 'sources' | 'activity' | 'createdAt'>[] {
  const rows = store.db.query('SELECT id, question, answer, sources, activity, created_at AS createdAt FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq')
    .all(chat) as { id: string; question: string; answer: string; sources: string; activity: string | null; createdAt: number }[];
  return rows.map((row) => ({ ...row, sources: JSON.parse(row.sources) as ChatTurn['sources'], activity: row.activity ? JSON.parse(row.activity) as ChatTurn['activity'] : undefined }));
}

type Row = { id: string; thread_id: string; seq: number; question: string; answer: string; activity: string | null };

/** A damaged note must not keep a chat from opening or a record from being deleted for good. */
export function givenOf(activity: unknown): Given | undefined {
  const given = (activity as { given?: Given } | undefined)?.given;
  return given && Array.isArray(given.records) && Array.isArray(given.named) && typeof given.at === 'number' ? given : undefined;
}

/** What `activity.recalled` names, as far as it still exists. */
export function recalledNames(store: Store, recalled: Recalled | undefined) {
  const chats = (Array.isArray(recalled?.chats) ? recalled.chats : []).flatMap(({ chat, turn }) => {
    const row = store.db.query('SELECT t.id, t.title FROM chat_threads t JOIN chat_turns c ON c.thread_id = t.id WHERE t.id = ? AND c.id = ? AND c.receipt_for IS NULL').get(chat, turn) as { id: string; title: string } | null;
    return row ? [row] : [];
  });
  return chats.length ? [...new Map(chats.map((chat) => [chat.id, chat])).values()] : undefined;
}

/**
 * Part of deleting records for good, while their text can still be read. Takes their ids out of what every question was
 * sent. An answer written with one of them in front of the model could repeat it in any words, so it is never sent to a
 * model again, and neither is one that came later in that chat. Answers from before these ids were kept are compared by words.
 */
export function forgetGiven(store: Store, ids: readonly string[], names: (text: string) => boolean = () => false) {
  const gone = new Set(ids);
  const list = JSON.stringify(ids);
  const versions = store.db.query('SELECT data FROM record_versions WHERE record_id IN (SELECT value FROM json_each(?))').all(list) as { data: string }[];
  const facts = store.db.query('SELECT value FROM facts WHERE record_id IN (SELECT value FROM json_each(?))').all(list) as { value: string }[];
  const made = (store.db.query('SELECT min(created_at) AS at FROM records WHERE id IN (SELECT value FROM json_each(?))').get(list) as { at: number | null }).at ?? 0;
  const words = wordsOf([...versions.flatMap(({ data }) => Object.values(JSON.parse(data) as object)), ...facts.map(({ value }) => value)].join('\n'));
  const save = store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?');
  const spoiled = new Set<string>();
  /** Turns no model gets any more. An answer written with one of them in front of the model goes with it. */
  const turns = new Set<string>();
  // By time, so that a turn an answer used is always looked at before that answer.
  for (const row of store.db.query(`SELECT id, thread_id, seq, question, answer, activity FROM chat_turns
    WHERE receipt_for IS NULL AND created_at >= ? ORDER BY created_at, seq`).all(made) as Row[]) {
    let activity: Record<string, unknown> | null = null;
    try { activity = JSON.parse(row.activity ?? 'null') as Record<string, unknown> | null; } catch { /* Nothing in it can be read, so nothing in it is sent. */ }
    const given = givenOf(activity);
    const records = given?.records.filter(({ id }) => !gone.has(id)).map(({ from, ...record }) => from && !gone.has(from) ? { ...record, from } : record);
    const named = given?.named.filter((id) => !gone.has(id));
    const recalled = (activity as { recalled?: Recalled } | null)?.recalled;
    const [behind, about] = [idsOf(recalled?.records), idsOf(recalled?.about)];
    const had = names(row.answer) || [...behind, ...about].some((id) => gone.has(id)) || (given ? records!.length < given.records.length || named!.length < given.named.length : quotes(row.answer, words, wordsOf(row.question)));
    const used = recalled?.chats;
    if (had || (Array.isArray(used) && used.some(({ turn }) => turns.has(turn)))) spoiled.add(row.thread_id);
    if (!spoiled.has(row.thread_id)) continue;
    turns.add(row.id);
    // Nothing lets this one go again.
    if (activity) delete activity.held;
    save.run(JSON.stringify({ mode: 'standard', steps: [], ...activity, ...(given && { given: { ...given, records, named } }),
      ...((behind.length || about.length) && { recalled: { ...recalled, records: behind.filter((id) => !gone.has(id)), about: about.filter((id) => !gone.has(id)) } }), unread: true }), row.id);
  }
}

/** A number that says something by itself. Shorter ones and years stand in many sentences. */
const LONG = /^(?!(?:19|20)\d\d$)\d{4,}$/;
/**
 * Says which removed fact holds a question back, so that the same fact can let it go again. Only four characters: too
 * little to find out the value, and always asked together with whether the question has a word of it.
 */
const tagOf = (recordId: string, value: string) => createHash('sha256').update(`${recordId}\n${plainWords(value)}`).digest('hex').slice(0, 4);
/** What a removed value can be recognized by in a text. `about` is its name and that of the record. */
function sayingOf(value: string, now: string, about: string) {
  const whole = plainWords(value);
  const [words, still] = [wordsOf(value), wordsOf(now)];
  const telling = [...words].filter((word) => !still.has(word));
  const gone = whole.trim().length > 1 && !plainWords(now).includes(whole);
  const short = /^\d+$/.test(whole.trim()) && !LONG.test(whole.trim());
  const around = wordsOf(about);
  return {
    /** Whether an answer can come from it. One word is enough, as the answer may be about this very record. */
    answer: (text: string) => quotes(text, words, still) || (gone && plainWords(text).includes(whole)),
    /**
     * Whether a question repeats it, whoever said it first: the whole value, a long number or every word of it. A bare
     * short number says nothing without what it is of.
     */
    question(text: string) {
      const found = wordsOf(text);
      if (gone && plainWords(text).includes(whole) && (!short || [...around].some((word) => found.has(word)))) return true;
      return telling.some((word) => LONG.test(word) && found.has(word)) || (words.size > 1 && telling.length > 0 && [...words].every((word) => found.has(word)));
    },
    /** The words of it that a text has. */
    shared: (text: ReadonlySet<string>) => telling.filter((word) => text.has(word)),
  };
}
const activityOf = (stored: string | null) => {
  try { return JSON.parse(stored ?? 'null') as (Record<string, unknown> & Pick<ChatActivity, 'unread' | 'held'>) | null; } catch { return null; /* Nothing in it can be read, so nothing in it is sent. */ }
};

/**
 * Part of removing a fact from a record, while its value can still be read: nothing says afterwards what it was. Answers
 * that give the value, and could have it from that record, go to no model any more, and neither do questions that repeat it.
 *
 * A question that only shares a word with it is the person's own, and stays when the person had that word first. When an
 * answer had brought it into the chat, as in "Why no walnuts?", nobody can tell. It is held back until the same fact is added
 * to the record again. `now` is what the record still says, `about` the name of the fact and of the record.
 */
export function forgetFact(db: Store['db'], recordId: string, value: string, now: string, about = '') {
  const says = sayingOf(value, now, about);
  const tag = tagOf(recordId, value);
  /** The chats that can have it: those that had the record, and those of which nothing says what they had. */
  const chats = new Map<string, { had: boolean; own: Set<string>; answered: Set<string> }>();
  const save = db.query('UPDATE chat_turns SET activity = ? WHERE id = ?');
  for (const row of db.query(`SELECT id, thread_id, question, answer, sources, activity FROM chat_turns WHERE receipt_for IS NULL ORDER BY created_at, seq`).all() as (Row & { sources: string })[]) {
    const chat = chats.get(row.thread_id) ?? { had: false, own: new Set<string>(), answered: new Set<string>() };
    chats.set(row.thread_id, chat);
    const asked = says.shared(wordsOf(row.question));
    for (const word of asked) if (!chat.answered.has(word)) chat.own.add(word);
    const doubt = asked.some((word) => !chat.own.has(word));
    for (const word of says.shared(wordsOf(row.answer))) chat.answered.add(word);
    // Once a chat had the record, a later answer in it can repeat the value.
    chat.had ||= (row.activity ?? '').includes(recordId) || row.sources.includes(recordId);
    if (!chat.had && (row.activity ?? '').includes('"given"')) continue;
    const [answer, question] = [says.answer(row.answer), says.question(row.question)];
    const hold = !question && doubt && chat.had;
    if (!answer && !question && !hold) continue;
    const { held, ...activity } = activityOf(row.activity) ?? {};
    if (activity.unread === true && !held) continue;
    const then = answer || held?.answer || activity.unread === 'answer';
    const facts = [...new Set([...held?.facts ?? [], ...(hold ? [tag] : [])])];
    save.run(JSON.stringify({ mode: 'standard', steps: [], ...activity, ...(question ? { unread: true } : facts.length ? { unread: true, held: { facts, answer: then } } : { unread: 'answer' }) }), row.id);
  }
}

/** Part of adding a fact to a record: questions that were only held back because it had been removed go along again. */
export function rememberFact(db: Store['db'], recordId: string, value: string) {
  const tag = tagOf(recordId, value);
  const words = wordsOf(value);
  const save = db.query('UPDATE chat_turns SET activity = ? WHERE id = ?');
  for (const row of db.query(`SELECT id, question, activity FROM chat_turns WHERE receipt_for IS NULL AND instr(activity, '"held"') > 0`).all() as Row[]) {
    const { held, unread: _, ...activity } = activityOf(row.activity) ?? {};
    if (!held?.facts.includes(tag) || !quotes(row.question, words, new Set())) continue;
    const facts = held.facts.filter((item) => item !== tag);
    save.run(JSON.stringify({ ...activity, ...(facts.length ? { unread: true, held: { ...held, facts } } : held.answer ? { unread: 'answer' } : {}) }), row.id);
  }
}
