import { wordsOf } from '../chat/quotes';
import { chatTurns, givenOf, idsOf } from '../chat/given';
import { notesOf } from '../chat-tags/note';
import type { TagNote } from '../chat-tags/sent';
import type { Store, StoredRecord } from '../db/store';
import { type RecordData, relationIds } from '../domain/fields';
import { plainWords } from '../find/match';
import type { EarlierTurn } from './conversation';
import { storedVersions, valuesOf } from './conversation-versions';
import { daysIn, oldValues } from './old-values';
import type { RecordAccess } from './record-access';

/** The longest value that is looked for as a whole, such as a full name. */
const WHOLE = 200;
/** Turns right before an answer that it can refer to without any word of theirs, as in "Yes, she is". */
const NEAR = 4;
/** What of an earlier question and its answer stays out. */
export type Quiet = 'none' | 'answer' | 'all';

type Versions = ReturnType<typeof storedVersions>;
/** When a question was asked. What was written later was not in front of the model. */
const askedAt = (turn: EarlierTurn) => Math.min(givenOf(turn.activity)?.at ?? Infinity, turn.createdAt);
const textOf = ({ question, answer }: EarlierTurn) => `${question}\n${answer}`;
/** The words of a text, with the days it names in words. */
const wordsIn = (text: string, at: number) => new Set([...wordsOf(text), ...daysIn(text, at)]);

/** What each record says, worked out once however many chats and turns had it. */
function recordTexts(versions: Versions) {
  const kept = <T>(make: (id: string) => T) => { const known = new Map<string, T>(); return (id: string) => { if (!known.has(id)) known.set(id, make(id)); return known.get(id)!; }; };
  const records = new Map<string, StoredRecord>();
  const now = kept((id) => { const text = versions.now(records.get(id)!).join('\n'); return { words: wordsOf(text), plain: plainWords(text) }; });
  const ever = kept((id) => versions.ever(id));
  return { ever, names: kept((id) => versions.names(id)), words: kept((id) => wordsOf(ever(id).join('\n'))), now: (record: StoredRecord) => { records.set(record.id, record); return now(record.id); } };
}

/** What may not be said any more: single words, and values of several words by their first one. */
class Lost {
  private readonly words = new Set<string>();
  private readonly whole = new Map<string, Set<string>>();
  get empty() { return !this.words.size && !this.whole.size; }
  /** A name counts also when it is one word that says little by itself, such as Minh. */
  add(texts: readonly string[], names: readonly string[] = []) {
    for (const word of wordsOf([...texts, ...names].join('\n'))) this.words.add(word);
    for (const [index, text] of [...texts, ...names].entries()) {
      const plain = text.length <= WHOLE ? plainWords(text) : '';
      const [first, second] = plain.trim().split(' ');
      if (!first || (!second && (index < texts.length || first.length < 2))) continue;
      if (!this.whole.has(first)) this.whole.set(first, new Set());
      this.whole.get(first)!.add(plain);
    }
  }
  /** What of it stands in a text: words, and values as a whole. */
  in(text: string, at: number) {
    const plain = plainWords(text);
    return { words: [...wordsIn(text, at)].filter((word) => this.words.has(word)),
      values: [...new Set(plain.trim().split(' '))].flatMap((word) => [...this.whole.get(word) ?? []].filter((value) => plain.includes(value))) };
  }
}

/**
 * Which turns no model may get again: their answer rests on a record that was erased, or cites one this question may not
 * read, or speaks of an organization it leaves out. An answer may also repeat a record it was given without citing it, and a
 * later question can repeat that answer. When one of those records was deleted, may not be read any more, or was changed
 * since, a turn stays only if everything in it can come from somewhere else: from what a record that may be read says now,
 * or from the person, who said it first. An answer that used an older one goes when that one is gone
 * or was written anew, and one that used a memory or looked at a picture when that is gone. What a connection between two records was called counts
 * like a value, once the person took it away or gave it another name, or once one of the two is outside of what the chat is limited to.
 *
 * An answer about a record goes also when it gives a value that this record has lost, whoever else still has it: that Ansel
 * works at a place is not true any more because the place is still there. A short answer can leave that to the question.
 *
 * In a chat that is held to its datasets, an answer that was written with more than those in front of the model stays out
 * whatever it says, see `heldTo`. The same goes for one that had something tagged from outside, and those after it in that chat.
 *
 * The question stays when only its answer goes, as the next one can refer to it. It goes too when it gives a lost value or
 * the name of something that is gone, although the person may have typed it, or when the turn was marked after deleting for good.
 *
 * The turns are looked at in order and each only once, as every one of them depends on those before it.
 */
function reader(store: Store, turns: readonly EarlierTurn[], access: RecordAccess, versions: Versions, texts: ReturnType<typeof recordTexts>, older: (chat: string, turn: string, before: number) => boolean) {
  const out: Quiet[] = [];
  const lost = new Set<string>();
  const known = new Set<string>();
  const gone = new Lost();
  const explained = { words: new Set<string>(), plain: [] as string[] };
  /** What may be said, not read yet: records, and names of linked ones. It is only needed once something is lost. */
  let waiting: (StoredRecord | string)[] = [];
  const own = { words: new Set<string>(), answered: new Set<string>(), next: 0 };
  /** Records that were changed since this chat first had them. */
  const outdated = new Map<string, StoredRecord>();
  /** Nothing is left to compare with, as after a record was deleted for good. */
  let unknown = false;
  const old = oldValues(store, turns);
  /** Records an answer was written with that are still there, but outside of what the chat is limited to now. */
  const outside = new Set<string>();
  /** What was tagged so far. Every later answer of the chat had it in front of the model too. */
  const tagged: TagNote[] = [];
  const memory = store.db.query('SELECT 1 FROM studio_entries WHERE id = ?');
  const datasetOf = store.db.query('SELECT collection_id AS id FROM records WHERE id = ?');
  const lose = (id: string) => { if (!lost.has(id)) { lost.add(id); gone.add(texts.ever(id), texts.names(id)); } };
  const linked = (record: StoredRecord, data: RecordData) => versions.relations(record.collectionId).flatMap(({ key }) => relationIds(data[key]));
  /** What a record said since a version and does not say now. What it still says is explained by itself. */
  const changed = new Set<string>();
  const outgrown = (record: StoredRecord, version: number) => {
    const key = `${record.id} ${version}`;
    if (changed.has(key)) return;
    changed.add(key);
    const before = versions.since(record.id, version);
    if (before.length < 2) return;
    outdated.set(record.id, record);
    gone.add(before.flatMap(valuesOf), before.map((data) => versions.title({ ...record, data })));
    // The name of a record it was linked with then.
    const still = new Set(linked(record, record.data));
    for (const id of new Set(before.flatMap((data) => linked(record, data)))) if (!still.has(id) && !access.present(id)) lose(id);
  };
  /** A linked record is only named, so of what it said before only an old name counts. */
  const renamed = (id: string, at: number) => {
    const key = `${id} name`;
    const [then, latest] = [versions.at(id, at), versions.latest(id)];
    if (then === latest || changed.has(`${key} ${then}`)) return;
    changed.add(`${key} ${then}`);
    const record = store.getRecord(id);
    const name = versions.title(record);
    const before = versions.since(id, then).map((data) => versions.title({ ...record, data })).filter((old) => old && old !== name);
    if (before.length) { gone.add([], before); waiting.push(name); }
  };
  /**
   * Whether a turn about a record that was changed since then gives a value this very record has lost, in its answer or in its
   * question. The person's words count less strictly: a whole value or a number, and not the old name of the record itself.
   */
  const outlived = new Map<string, { lost: Lost; names: string[]; whole: string[]; now: ReturnType<typeof texts.now> }>();
  const superseded = (turn: EarlierTurn, at: number, part: 'question' | 'answer') => {
    if (!outdated.size) return false;
    const plain = plainWords(textOf(turn));
    const cited = new Set(turn.sources.map(({ id }) => id));
    for (const [id, record] of outdated) {
      const [then, latest] = [versions.at(id, at), versions.latest(id)];
      if (then === latest) continue;
      const key = `${id} ${then}`;
      if (!outlived.has(key)) {
        const before = versions.since(id, then);
        const still = new Set(linked(record, record.data));
        const left = [...new Set(before.flatMap((data) => linked(record, data)))].filter((other) => !still.has(other)).flatMap((other) => texts.names(other));
        const lost = new Lost();
        lost.add([...before.flatMap(valuesOf), ...left], left);
        // The names of the records it is linked with now are its values too.
        const now = [...versions.now(record), ...[...still].flatMap((other) => access.present(other) ? [versions.title(access.present(other)!)] : [])].join('\n');
        const names = [...new Set(before.map((data) => plainWords(versions.title({ ...record, data }))))].filter((name) => name.trim());
        const whole = [...before.flatMap(valuesOf).filter((value) => value.length <= WHOLE), ...left].map(plainWords).filter((value) => value.trim().length > 1 && !names.includes(value));
        outlived.set(key, { lost, names, whole: [...new Set(whole)], now: { words: wordsOf(now), plain: plainWords(now) } });
      }
      const { lost, names, whole, now } = outlived.get(key)!;
      if (!cited.has(id) && !names.some((name) => plain.includes(name))) continue;
      const found = lost.in(turn[part], at);
      const words = found.words.filter((word) => !now.words.has(word));
      const asks = part === 'question' && plainWords(turn.question);
      if (asks ? words.some((word) => /\d/.test(word)) || whole.some((value) => asks.includes(value) && !now.plain.includes(value))
        : words.length || found.values.some((value) => !now.plain.includes(value))) return true;
    }
    return false;
  };
  /** Whether the person said this before any answer did. */
  const saidFirst = (value: string, until: number) => {
    for (let at = 0; at <= until; at += 1) {
      if (plainWords(turns[at]!.question).includes(value)) return true;
      if (plainWords(turns[at]!.answer).includes(value)) return false;
    }
    return false;
  };
  /** Whether a text gives something lost that no record explains. With `index`, what the person said first is theirs. */
  const repeats = (text: string, at: number, index?: number) => {
    if (gone.empty) return false;
    for (const item of waiting) {
      const { words, plain } = typeof item === 'string' ? { words: wordsOf(item), plain: plainWords(item) } : texts.now(item);
      for (const word of words) explained.words.add(word);
      explained.plain.push(plain);
    }
    waiting = [];
    for (; index !== undefined && own.next <= index; own.next += 1) {
      const turn = turns[own.next]!;
      for (const word of wordsIn(turn.question, askedAt(turn))) if (!own.answered.has(word)) own.words.add(word);
      for (const word of wordsIn(turn.answer, askedAt(turn))) own.answered.add(word);
    }
    const { words, values } = gone.in(text, at);
    return words.some((word) => !explained.words.has(word) && !(index !== undefined && own.words.has(word)))
      || values.some((value) => !explained.plain.some((plain) => plain.includes(value)) && !(index !== undefined && saidFirst(value, index)));
  };

  const look = (index: number): Quiet => {
    const turn = turns[index]!;
    const at = askedAt(turn);
    const given = givenOf(turn.activity);
    const recalled = turn.activity?.recalled;
    const sent = new Map(given?.records.map(({ id, version }) => [id, version]));
    const about = new Set(idsOf(recalled?.about));
    tagged.push(...notesOf(turn.activity));
    /** Whether the request could not name this record at all, as links were not followed out of the datasets it was limited to. */
    const unnamed = (id: string) => { const dataset = given?.within && datasetOf.get(id) as { id: string } | null; return Boolean(dataset && (!idsOf(given.within).includes(dataset.id) || idsOf(given.tagged).includes(dataset.id))); };
    for (const id of new Set([...sent.keys(), ...given?.named ?? [], ...turn.sources.map((source) => source.id), ...idsOf(recalled?.records), ...about])) {
      const record = access.read(id);
      if (!record) {
        // The lines about the user tell of records the chat may not read. What they say now explains the answer, and nothing else of those records does.
        const told = Boolean(recalled?.profile) && about.has(id) && access.background().records.includes(id);
        if (told && !changed.has('background')) { changed.add('background'); waiting.push(access.background().text); }
        // Deleted for good by a version of Lumen that did not know of this list.
        if (!access.present(id) && !versions.exists(id)) unknown = true;
        lose(id);
        if (!told && !access.present(id) && store.links.describe(id)) outside.add(id);
        continue;
      }
      const version = sent.get(id) ?? versions.at(id, at);
      if (version !== versions.latest(id)) outgrown(record, version);
      const refused = versions.refused(id, at);
      if (refused.length && !changed.has(`${id} facts ${refused.length}`)) { changed.add(`${id} facts ${refused.length}`); gone.add(refused); }
      if (!known.has(id)) { known.add(id); waiting.push(record); }
      // The name of a linked record stands in the record that links to it.
      for (const other of linked(record, record.data)) {
        if (access.within(record) && unnamed(other)) continue;
        if ((access.within(record) && access.named(other, false, true)) || access.present(other)) renamed(other, at);
        else lose(other);
      }
    }
    for (const { label } of versions.parted(sent, at)) if (!changed.has(`${label} label`)) { changed.add(`${label} label`); gone.add([label]); }
    // A later record can be connected with an earlier one, so all of them are looked at again.
    if (outside.size) for (const { source, target, label } of versions.called([...known, ...outside])) {
      if (!outside.has(source) && !outside.has(target)) waiting.push(label);
      else if (!changed.has(`${label} outside`)) { changed.add(`${label} outside`); gone.add([label]); }
    }
    const held = old(turn);
    for (const { id, version } of held) { const record = access.read(id); if (record) outgrown(record, version); else lose(id); }
    // An answer to a card repeats the words of the message with that card, so it goes by the datasets and tags that one was written with too.
    const card = turn.activity?.answers && turns[index - 1];
    if (unknown || turn.activity?.unread === true || access.elsewhere(turn.question) || (card && (!access.heldTo(givenOf(card.activity)) || access.apart(givenOf(card.activity), tagged)))) return 'all';
    // What was seen in a picture, or in a file that went as it is, stands in no record, like what a memory said.
    const forgotten = idsOf(recalled?.saved).some((id) => memory.get(id) === null) || [...idsOf(turn.activity?.page?.seen), ...idsOf(turn.activity?.page?.whole)].some((id) => !access.read(id));
    const asksOld = superseded(turn, at, 'question');
    const out = asksOld || !access.heldTo(given) || access.apart(given, tagged) || forgotten || held.length > 0 || turn.activity?.unread === 'answer' || turn.sources.some(({ id }) => !access.read(id))
      || access.elsewhere(turn.answer)
      // It can repeat what an older chat said, which goes by the same rules.
      || (Array.isArray(recalled?.chats) && recalled.chats.some(({ chat, turn: id }) => older(chat, id, at)))
      || superseded(turn, at, 'answer') || repeats(textOf(turn), at, index);
    const quiet = !out ? 'none' : asksOld || repeats(turn.question, at) ? 'all' : 'answer';
    // Its words are not stored anywhere else, so a later answer is compared with this one.
    if (forgotten) gone.add([turn.answer]);
    return quiet;
  };
  let looking = false;
  const quiet = (index: number): Quiet => {
    // Only turns that lead to each other in a circle ask for one that is not done. No answer can be older than what it used.
    if (looking && index >= out.length) return 'all';
    looking = true;
    while (out.length <= index) out.push(look(out.length));
    looking = false;
    return out[index]!;
  };
  /** Whether the name of this chat may go along. It is often its first question, and stands with every other turn too. */
  const named = (title: string) => turns.every((_, index) => quiet(index) !== 'all') && !repeats(title, turns[0]?.createdAt ?? 0);
  return { quiet, named };
}

/**
 * The turns that stay quiet, for one question. Older chats lead to each other, so each is worked out once and kept until
 * something is written to the database.
 */
export function quietTurns(store: Store, fresh: () => RecordAccess) {
  const counters = [store.db.query('SELECT total_changes() AS n'), store.db.query('PRAGMA data_version')];
  interface Chat extends ReturnType<typeof reader> { turns: EarlierTurn[]; places: Map<string, number> }
  let kept: { stamp: string; access: RecordAccess; versions: Versions; texts: ReturnType<typeof recordTexts>; chats: Map<string, Chat>; done: Map<readonly EarlierTurn[], Map<string, Quiet[]>> } | undefined;
  const state = () => {
    const stamp = JSON.stringify(counters.map((counter) => counter.get()));
    if (kept?.stamp !== stamp) { const versions = storedVersions(store, true); kept = { stamp, access: fresh(), versions, texts: recordTexts(versions), chats: new Map(), done: new Map() }; }
    return kept!;
  };
  const chatOf = (id: string) => {
    const { access, versions, texts, chats } = state();
    let chat = chats.get(id);
    if (!chat) {
      const turns = chatTurns(store, id);
      chats.set(id, chat = { turns, places: new Map(turns.map((turn, at) => [turn.id, at])), ...reader(store, turns, access, versions, texts, older) });
    }
    return chat;
  };
  /** Whether a turn of an older chat is quiet. One that is gone, or was written anew after an answer used it, is too. */
  const older = (id: string, turn: string, before = Infinity): boolean => {
    const chat = chatOf(id);
    const at = chat.places.get(turn);
    if (at === undefined || chat.turns[at]!.createdAt > before) return true;
    return chat.quiet(at) !== 'none';
  };
  return {
    /** For the turns of this chat, with what it may read. A request is written several times, so this is kept as well. */
    of(turns: readonly EarlierTurn[], access: RecordAccess): Quiet[] {
      const { versions, texts, done } = state();
      if (!done.has(turns)) done.set(turns, new Map());
      const kept = done.get(turns)!;
      if (!kept.has(access.key)) {
        const { quiet } = reader(store, turns, access, versions, texts, older);
        kept.set(access.key, turns.map((_, at) => quiet(at)));
      }
      return kept.get(access.key)!;
    },
    older: (chat: string, turn: string) => older(chat, turn),
    named: (chat: string, title: string) => chatOf(chat).named(title),
    /**
     * The records and memories an answer that used this one can repeat: what it and the few turns before it were written
     * with, and of what its chat had before those, all it has a word of. With the rest, the list would grow with every question.
     */
    behind(id: string, turn: string) {
      const { turns, places } = chatOf(id);
      const { texts } = state();
      const at = places.get(turn) ?? -1;
      const used = turns[at];
      if (!used) return { records: [], about: [], saved: [] };
      const had = ({ sources, activity }: EarlierTurn) => { const given = givenOf(activity); return [...given?.records.map((item) => item.id) ?? [], ...given?.named ?? [], ...sources.map((item) => item.id)]; };
      const recalled = (list: 'records' | 'about' | 'saved', from: readonly EarlierTurn[]) => from.flatMap(({ activity }) => idsOf(activity?.recalled?.[list]));
      const before = turns.slice(0, at + 1);
      const direct = new Set(turns.slice(Math.max(0, at - NEAR), at + 1).flatMap(had));
      const words = wordsIn(textOf(used), askedAt(used));
      const plain = plainWords(textOf(used));
      const says = (record: string) => { const there = texts.words(record); for (const word of words) if (there.has(word)) return true; return texts.names(record).some((name) => plain.includes(plainWords(name))); };
      return { records: [...direct, ...[...new Set([...before.flatMap(had), ...recalled('records', before)])].filter((record) => !direct.has(record) && says(record))],
        about: [...new Set(recalled('about', before))], saved: [...new Set(recalled('saved', before))] };
    },
  };
}
export type QuietTurns = ReturnType<typeof quietTurns>;
