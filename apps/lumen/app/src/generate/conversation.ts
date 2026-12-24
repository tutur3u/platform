import { type Given, givenOf, type GivenRecord } from '../chat/given';
import type { ChatTurn } from '../chat/types';
import type { Store, StoredRecord } from '../db/store';
import { askFacts } from '../facts/ask';
import { localDay } from '../facts/dates';
import { type Period, periodsIn } from '../facts/when';
import { isAbout, type OrganizationLens } from '../profile/lens';
import { documentOf, partOf } from '../retrieval/document';
import type { Hit } from '../retrieval/types';
import { type AskBudget, type AskSource, renumbered } from './ask-context';
import { missingLine, undecidedLine } from './ask-totals';
import { headings, storedVersions } from './conversation-versions';
import { type RecordAccess, sentThrough, type Through } from './record-access';
import { dayWords } from './in-words';
import { type Readable, type RecordText, recordWriter } from './record-line';
import { plainWords } from '../find/match';
import { type QuietTurns, quietTurns } from './quiet-turns';
import type { Locale, TextInput } from './types';

export type EarlierTurn = Pick<ChatTurn, 'id' | 'question' | 'answer' | 'sources' | 'activity' | 'createdAt'>;

/** Turns that stay a question and an answer when a chat is shortened, and how much of each is told. */
const KEPT = { turns: 5, answer: 3_000 } as const;
/** The turns before those. What the person said gets more room than what a model answered. */
const TOLD = { question: 600, answer: 300 } as const;
/** The most of an answer that goes along with the records it was written from. */
const ANSWER = 8_000;
/** Stands where an answer was. It says nothing about the record, not even whether it was changed or deleted. */
export const LEFT_OUT = '(This answer was left out because a record changed.)';
/** Questions without their answer that a model with only its own records per question gets those records again for, and how many. */
const AGAIN = { turns: 2, records: 3 } as const;
/** Records the last answers were about that a conversation starts over with, once one that was sent has changed. */
const USED = 20;
/** Citations have up to three digits. */
export const NUMBERS = 999;
const EDGES = 200;

interface Shape { start: number; kept: number; told: number }
interface Present { version: number; parts: [number, number][] | null; /** Only a page brought it, and without the name of a linked record. */ page?: boolean; closed?: boolean }

const cut = (text: string, most: number) => {
  if (text.length <= most) return text;
  const part = text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '');
  const space = part.lastIndexOf(' ');
  return `${space > most / 2 ? part.slice(0, space) : part}…`;
};
const asked = (turn: EarlierTurn) => dayWords(localDay(turn.activity?.given?.at ?? turn.createdAt), turn.activity?.given?.language ?? 'en');

/** Where the last request began: with which turn its records started, and which ones before it went in a short form. */
function shapeOf(turns: readonly EarlierTurn[]): Shape | undefined {
  const at = (id: string | null | undefined) => turns.findIndex((turn) => turn.id === id);
  const given = givenOf(turns.at(-1)?.activity);
  if (!given) return undefined;
  const start = given.start === null ? turns.length - 1 : at(given.start);
  const kept = given.kept ? at(given.kept) : start;
  const told = given.told ? at(given.told) : kept;
  const whole = turns.slice(Math.max(0, start)).every((turn) => givenOf(turn.activity));
  return start >= 0 && kept >= 0 && told >= 0 && told <= kept && kept <= start && whole ? { start, kept, told } : undefined;
}

export interface ConversationOptions {
  /** Taken anew each time the messages are written. */
  access: (through: Through) => RecordAccess;
  lens: OrganizationLens;
  /** The one dataset of the chat, whose name does not stand with each record then. */
  collectionId?: string;
  /** Which turns no model may get, shared with the search in older chats. */
  quiet?: QuietTurns;
  /** Only the last questions and answers, as they were written. Their records do not come along: every question gets its own. */
  plain?: boolean;
  /** For a lookup: the number of each record the model has, where new ones go on, and the version of those it has in full. */
  numbers?: ReadonlyMap<string, number>;
  whole?: ReadonlyMap<string, number>;
}

/**
 * The conversation so far as a model gets it. Each question keeps the records it was sent with, written again from their
 * stored versions, so it is the same text as before and a provider can reuse it. A record has one number throughout.
 * Whatever may not be read any more is not written, and an answer that rests on it stays out.
 *
 * Once a record in it was changed or deleted, the conversation starts over: one list with everything as it is now, and
 * before it only questions and answers. With a second list that held just what had changed, a model took the first
 * one for outdated.
 */
export function openConversation(store: Store, turns: readonly EarlierTurn[], options: ConversationOptions) {
  const { lens, collectionId, plain = false } = options;
  const versions = storedVersions(store);
  const quiet = options.quiet ?? quietTurns(store, () => options.access(new Map()));
  const all = turns.length;
  const found = plain ? { start: all, kept: Math.max(0, all - KEPT.turns), told: Math.max(0, all - KEPT.turns) } : shapeOf(turns);
  let shape = found ?? { start: all, kept: all, told: all };
  /** Set when it starts over for a change: the records that changed. */
  let renewing: readonly string[] | undefined;

  /** `next` is the new question, of which only the records are written here. */
  const build = (next?: Given, periods: readonly Period[] = []) => {
    const access = options.access(sentThrough(turns, next?.records));
    const writer = recordWriter(store, { collectionId, lens });
    const numbers = new Map(options.numbers);
    let last = Math.max(0, ...numbers.values());
    const numberOf = (id: string) => numbers.get(id) ?? numbers.set(id, ++last).get(id)!;
    const sources: (AskSource | undefined)[] = [];
    const present = new Map<string, Present>();
    /** Records that were changed since they were sent, and whether only a page brought them. */
    const stale = new Map<string, boolean>();
    /** After it started over: records the last answers were about. */
    const used = new Map<string, boolean>();
    /** Records with a line of their own, which an answer can point to. */
    const lined = new Set<string>();
    const messages: TextInput['messages'] = [];
    const heads: number[] = [];
    const said: EarlierTurn[] = [];
    let opening = '';
    let marked = false;
    /** Whether a record that is sent with an earlier question is not what it was, and those that can be sent as they are now. */
    let altered = false;
    const outdated = new Set<string>();
    let edgesTo = 0;
    /** What Lumen says about facts itself, by record: those nobody decided between, and whether some or all are not there. */
    const undecided = new Map<string, string[]>();
    const missing = new Map<string, 'some' | 'all'>();
    /** The languages facts were told in, this question's last. */
    const languages = new Set<Locale>();
    /** How the records of the last question are connected. */
    let connections: string[] = [];

    const source = (id: string, linked: boolean, passage?: AskSource['passage']) => {
      const found = store.links.describe(id);
      if (found) sources[numberOf(id) - 1] = { ...found, linked, ...(passage ? { passage } : {}) };
    };
    const title = (id: string) => {
      const record = access.read(id);
      const found = record && store.links.describe(id);
      if (!found || !record) return [];
      lined.add(id);
      if (!sources[numberOf(id) - 1]) source(id, false);
      return [`[${numberOf(id)}] ${JSON.stringify(found.title.slice(0, 200))} (collection ${JSON.stringify(store.getCollection(record.collectionId).name)})`];
    };

    const recordLine = (given: GivenRecord, { at, language }: Given, spans: readonly Period[]) => {
      const now = access.read(given.id);
      const record = now && versions.read(given.id, given.version, now);
      if (!record) return [];
      // What a person took out of a record goes to no model again. The next question sends what it says now.
      if (now !== record && !versions.same(now, given.version)) { stale.set(given.id, Boolean(given.page)); return []; }
      const item: RecordText = { record, title: versions.title(record), ...(given.from ? { from: numberOf(given.from) } : {}) };
      if (given.part) {
        const [start, end, heading] = given.part;
        const { text } = documentOf(record, store.getCollection(record.collectionId));
        const excerpt = partOf(text, start, end);
        if (!excerpt || end > text.length) return [];
        item.hit = { excerpt, path: headings(text)[heading] ?? [] };
      }
      const number = numberOf(given.id);
      const before = present.get(given.id);
      const note = !before ? '' : ` (more of [${number}])`;
      let closed = false;
      // Only a page brought it, or a person who tagged it: what it links to elsewhere stays out.
      const alone = given.page || access.alone(now);
      if (alone) item.mayName = (id) => { const open = access.inScope(id); closed ||= !open; return open; };
      const readable: Readable = (id, name) => {
        if ((present.has(id) || mine.has(id)) && (name ? access.present(id) : access.read(id))) return true;
        if (given.from || !access.named(id, false, name)) return false;
        const open = access.named(id, alone, name);
        closed ||= !open;
        return open;
      };
      const whole = writer.whole(item, number, note, readable, { periods: given.dated ? spans : [], facts: given.facts, changes: given.changes, changed: given.changes !== undefined, at, language });
      const current = versions.latest(given.id) === given.version;
      source(given.id, Boolean(given.from), given.part && current ? { start: given.part[0], end: given.part[1], updatedAt: record.updatedAt, collectionUpdatedAt: store.getCollection(record.collectionId).updatedAt } : undefined);
      marked ||= isAbout(whole.mark);
      undecided.set(given.id, whole.open);
      // Sent again with another part, a record can have its facts from before.
      if (whole.missing && (!before || missing.has(given.id))) missing.set(given.id, missing.get(given.id) === 'some' ? 'some' : whole.missing);
      else missing.delete(given.id);
      present.set(given.id, { version: given.version, ...(alone ? { page: true, closed } : {}), parts: !given.part || (before && !before.parts) ? null : [...(before?.parts ?? []), [given.part[0], given.part[1]]] });
      lined.add(given.id);
      return [whole.text];
    };

    let mine = new Set<string>();
    /** Everything one question added, which comes back unchanged with every later one. */
    const block = (given: Given, spans: readonly Period[]) => {
      const language = given.language ?? 'en';
      languages.delete(language);
      languages.add(language);
      for (const { id } of given.records) numberOf(id);
      for (const id of given.named) numberOf(id);
      mine = new Set(given.records.map(({ id }) => id));
      const lines = given.records.flatMap((record) => recordLine(record, given, spans));
      const edges = edgesOf(store, [...present.keys()], given.edges)
        .filter((edge) => mine.has(edge.source_id) || mine.has(edge.target_id) || edge.created_at > edgesTo).slice(0, given.connections ?? EDGES)
        .map((edge) => `[${numberOf(edge.source_id)}] -> [${numberOf(edge.target_id)}] ${JSON.stringify(edge.label)}`);
      edgesTo = Math.max(edgesTo, given.edges);
      connections = edges;
      lines.push(...edges);
      return lines.length ? `Records:\n${lines.join('\n')}\n` : '';
    };

    const silent = quiet.of(turns, access);
    const answerOf = (turn: EarlierTurn, most: number) => cut(renumbered(turn.answer, (index) => {
      const id = turn.sources[index]?.id;
      return id && lined.has(id) ? numberOf(id) : undefined;
    }), most);
    const say = (head: string, turn: EarlierTurn, most: number, whole: boolean) => {
      // What an answer cites always has a line above it, if only its name.
      const names = !whole ? [] : [...new Set(turn.sources.map(({ id }) => id))].filter((id) => !lined.has(id)).flatMap(title);
      const text = `${names.length ? `Named in the answer:\n${names.join('\n')}\n` : ''}\nQuestion, asked on ${asked(turn)}: ${turn.question}`;
      messages.push({ role: 'user', content: head ? head + text : text.trimStart() }, { role: 'assistant', content: whole ? answerOf(turn, most) : LEFT_OUT });
      heads.push(head.length, 0);
      said.push(turn);
    };

    /** The question alone, with the records it was about as far as they can be read, so that the next one can refer to it. */
    const answerless = (turn: EarlierTurn): EarlierTurn => ({ ...turn, answer: '', sources: turn.sources.flatMap((item) => {
      const found = access.read(item.id) && store.links.describe(item.id);
      return found ? [{ ...item, title: found.title }] : [];
    }) });
    const told = turns.slice(shape.told, shape.kept).flatMap((turn, at) => ({ none: [{ turn, whole: true }], answer: [{ turn: answerless(turn), whole: false }], all: [] })[silent[shape.told + at]!]);
    if (!plain && (told.length || shape.told > 0)) {
      const lines = told.map(({ turn, whole }) => {
        const names = whole ? [...new Set(turn.sources.map(({ id }) => id))].filter((id) => !lined.has(id)).flatMap(title) : [];
        said.push(turn);
        return [...names, JSON.stringify({ asked: asked(turn), question: cut(turn.question, TOLD.question), answer: whole ? answerOf(turn, TOLD.answer) : LEFT_OUT })].join('\n');
      });
      if (shape.told > 0) lines.unshift(`Messages before these that are not here: ${shape.told}.`);
      opening = `Earlier in this conversation, in short. What the user said counts, and answers can be out of date:\n${lines.join('\n')}\n\n`;
    }
    /** Only a page has brought it so far, so it names nothing from outside the datasets of the chat. */
    const onlyPage = (id: string) => { const had = turns.flatMap(({ activity }) => givenOf(activity)?.records.filter((item) => item.id === id) ?? []); return had.length > 0 && had.every(({ page }) => page); };
    /** Sends a record anew. One from outside the chat comes only with the record that links to it, if the question finds that. */
    const bring = (id: string, to = stale) => { const record = access.read(id); if (record && (access.within(record) || access.chosen(id)) && !present.has(id) && !stale.has(id)) to.set(id, onlyPage(id)); };
    /** The records of a question: those the answer named, or else those the question names. */
    const aboutOf = (turn: EarlierTurn) => {
      const asks = plainWords(turn.question);
      const cited = turn.sources.map(({ id }) => id);
      return cited.length ? cited : (givenOf(turn.activity)?.records ?? []).map(({ id }) => id).filter((id) => {
        const name = access.read(id) && plainWords(store.links.describe(id)?.title ?? '').trim();
        return name && asks.includes(` ${name} `);
      });
    };
    const again = (turn: EarlierTurn, most: number, to = stale) => { for (const id of aboutOf(turn).slice(0, most)) bring(id, to); };
    for (let at = shape.kept; at < all; at += 1) {
      const whole = silent[at] === 'none';
      const turn = whole ? turns[at]! : answerless(turns[at]!);
      const given = at >= shape.start ? givenOf(turn.activity) : undefined;
      if (at >= shape.start && turn.activity?.unread) altered = true;
      for (const { id, version } of given?.records ?? []) {
        const now = access.present(id);
        if (now && (versions.latest(id) === version || versions.same(now, version))) continue;
        altered = true;
        outdated.add(id);
      }
      if (silent[at] === 'all') {
        // Its records keep their numbers, so that nothing after it changes.
        for (const id of [...(given?.records ?? []).map((item) => item.id), ...(given?.named ?? [])]) numberOf(id);
        continue;
      }
      if (plain) {
        messages.push({ role: 'user', content: turn.question }, { role: 'assistant', content: whole ? turn.answer.slice(0, KEPT.answer) : LEFT_OUT });
        heads.push(0, 0);
        said.push(turn);
        // After a newer answer the next question is about that one.
        if (!whole && at >= all - AGAIN.turns && !silent.includes('none', at)) again(turn, AGAIN.records);
        continue;
      }
      const records = given ? block(given, periodsIn(turn.question, given.at)) : '';
      say(records ? opening + records : '', turn, given ? ANSWER : KEPT.answer, whole);
      if (!records && opening) messages.at(-2)!.content = opening + messages.at(-2)!.content;
      opening = '';
    }
    for (const id of renewing ?? []) bring(id);
    if (renewing) for (let at = all - 1; at >= shape.kept && used.size < USED; at -= 1) if (silent[at] !== 'all') again(answerless(turns[at]!), USED - used.size, used);
    const records = next ? block(next, periods) : '';
    if (next) for (const id of next.named) if (access.read(id) && !sources[numberOf(id) - 1]) source(id, false);
    const numbered = <T>(map: ReadonlyMap<string, T>) => [...map].map(([id, value]) => ({ at: numberOf(id), value })).sort((a, b) => a.at - b.at);
    const lacks = numbered(missing);
    /** What Lumen looked up about these records, right before the question. It has their numbers in this conversation. */
    const notes = lens.membership(Array.from({ length: sources.length }, (_, at) => ({ id: sources[at]?.id ?? '' })))
      + undecidedLine(numbered(undecided).flatMap(({ at, value }) => value.map((fact) => ({ fact, at }))), [...languages].at(-1))
      + missingLine({ all: lacks.flatMap(({ at, value }) => value === 'all' ? [at] : []), some: lacks.flatMap(({ at, value }) => value === 'some' ? [at] : []) });
    /** The records the last answer cites, by their numbers here. */
    const answered = [...new Set((said.at(-1)?.sources ?? []).flatMap(({ id }) => lined.has(id) ? [numberOf(id)] : []))];
    /** What the last two answers that name any records were about, the newest first. "Them" can mean the one before, too. */
    const about = [...new Set(said.map(aboutOf).filter((ids) => ids.length).slice(-2).reverse().flat())].filter((id) => access.read(id));
    return { answered, about, onlyPage, unasked: (id: string) => onlyPage(id) || !turns.some(({ activity }) => givenOf(activity)?.records.some((item) => item.id === id)), altered, short: plain ? 0 : told.length, messages, heads, sources, present, numbers, said, opening, records, connections, marked, stale, used, outdated, notes, languages: [...languages], missing: missing.size };
  };

  let built = build();
  const chars = () => built.messages.reduce((sum, { content }) => sum + content.length, built.opening.length);

  return {
    /** Nothing says how it was sent last, as in a chat from an older version. It has to be shortened first. */
    unknown: !found && all > 0,
    /** Whether a record in it was changed or deleted since it was sent. Then it starts over too. */
    get altered() { return built.altered; },
    /** Everything before the new question, as it is sent. */
    get texts() { return [...built.messages.map(({ content }) => content), ...(built.opening ? [built.opening] : []), ...(built.notes ? [built.notes] : [])]; },
    get chars() { return chars(); },
    get numbers() { return built.numbers.size; },
    get ids() { return new Set(built.present.keys()); },
    /** The records a follow-up can refer to. */
    get about() { return built.about; },
    /** The turns a follow-up can refer to, the last one last. */
    get said() { return built.said; },
    /** How many turns are only there in a short form. */
    get shortened() { return built.short; },
    /** The number a record has or would get next. */
    numberOf: (id: string) => built.numbers.get(id),
    /** Whether the conversation has this record as it is now, with the part that is wanted. */
    holds(record: StoredRecord, hit?: Pick<Hit, 'start' | 'end'>, periods: readonly Period[] = [], changed = false, page = false) {
      if (options.whole?.get(record.id) === versions.latest(record.id)) return true;
      const has = built.present.get(record.id);
      // The question itself may see the names that the page alone did not bring.
      if (has?.closed && !page) return false;
      if (!has || (has.version !== versions.latest(record.id) && !versions.same(record, has.version))) return false;
      if (periods.length) {
        // The facts have to say what held in that time.
        const { facts, origins } = askFacts(store.db, record.id, [...periods]);
        if (changed || (facts.length && !origins)) return false;
      }
      return has.parts === null || Boolean(hit && has.parts.some(([start, end]) => Math.min(end, hit.end) - Math.max(start, hit.start) >= 0.8 * (hit.end - hit.start)));
    },
    /** Whether earlier questions had this record, and never found it themselves. */
    came: (id: string) => built.onlyPage(id),
    /** Whether no question has found this record so far: only a page brought it, or nothing at all did. */
    paged: (id: string) => Boolean(built.present.has(id) ? built.present.get(id)!.page : built.stale.get(id) ?? built.used.get(id) ?? built.unasked(id)),
    /** The version of each record that is there in full, for lookups. */
    get whole() { return new Map([...built.present].flatMap(([id, { version, parts, closed }]) => parts || closed ? [] : [[id, version] as const])); },
    /** Records that were changed since they were sent and are not there any more, as they are now. */
    changed: () => [...built.stale.keys()].filter((id) => !built.present.has(id)).map((id) => store.getRecord(id)),
    /** After it started over: what the last answers were about, the newest first. */
    used: () => [...built.used.keys()].map((id) => store.getRecord(id)),
    /** Leaves out the oldest question and answer that is still there. */
    drop() {
      shape = { ...shape, kept: shape.kept + 1, told: shape.told + 1 };
      built = build();
    },
    /** Starts over with this question: its records are sent anew, and what came before goes in a short form that fits in `budget`. */
    shorten({ most, size }: AskBudget) {
      renewing = built.altered ? [...built.outdated] : undefined;
      const fits = (part: number) => built.messages.reduce((sum, { content }) => sum + size(content), size(built.opening)) <= most * part;
      shape = { start: all, kept: Math.max(0, all - KEPT.turns), told: Math.max(0, all - KEPT.turns) };
      built = build();
      while (shape.kept < all && !fits(0.7)) { shape = { start: all, kept: shape.kept + 1, told: shape.kept + 1 }; built = build(); }
      // The turns before those are told from the newest on, in steps, as each try writes them again.
      let step = Math.max(1, Math.ceil(shape.kept / 8));
      while (shape.told > 0) {
        const before = shape;
        shape = { ...shape, told: Math.max(0, shape.told - step) };
        built = build();
        if (fits(1)) continue;
        shape = before;
        built = build();
        if (step === 1) break;
        step = 1;
      }
    },
    /** What is kept with the answer, so that the next question can write all of this again. */
    given(records: GivenRecord[], named: string[], at: number, periods: readonly Period[], { most, size }: AskBudget, language: Locale): Given {
      const { newest } = store.db.query("SELECT coalesce(max(created_at), 0) AS newest FROM record_relationships WHERE status = 'active'").get() as { newest: number };
      const given: Given = { at, edges: newest, language, records, named, start: turns[shape.start]?.id ?? null,
        ...(shape.kept < shape.start ? { kept: turns[shape.kept]!.id } : {}), ...(shape.told < shape.kept ? { told: turns[shape.told]!.id } : {}) };
      const { connections } = build(given, periods);
      let used = 0;
      const room = connections.findIndex((line) => (used += size(line) + 1) > most);
      const cut = room < 0 ? connections.length : room;
      return room < 0 && cut < EDGES ? given : { ...given, connections: cut };
    },
    /** All messages with the new question last. Every record is looked at again now, as time can pass while a question is prepared. */
    write: (next: Given, periods: readonly Period[] = []) => (built = build(next, periods)),
    part: (record: StoredRecord, hit: Hit): GivenRecord['part'] => [hit.start, hit.end, hit.path.length
      ? headings(documentOf(record, store.getCollection(record.collectionId)).text).findIndex((path) => path.join('\n') === hit.path.join('\n')) : -1],
    version: (id: string) => versions.latest(id),
  };
}
export type Conversation = ReturnType<typeof openConversation>;

interface Edge { source_id: string; target_id: string; label: string; created_at: number }
/** Connections between records that were all sent, made up to a moment. */
function edgesOf(store: Store, ids: readonly string[], until: number) {
  if (ids.length < 2) return [];
  return store.db.query(`SELECT source_id, target_id, label, created_at FROM record_relationships
    WHERE status = 'active' AND created_at <= ?2 AND source_id IN (SELECT value FROM json_each(?1)) AND target_id IN (SELECT value FROM json_each(?1))
    ORDER BY created_at DESC, id`).all(JSON.stringify(ids), until) as Edge[];
}
