import { recordFor } from '../chat-page/check';
import type { pageContext } from '../chat-page/context';
import type { ChatScope } from '../chat/types';
import { type Given, idsOf as listOf, type Recalled } from '../chat/given';
import { startedFrom } from '../chat/copy';
import type { Store, StoredRecord } from '../db/store';
import { LumenError } from '../errors';
import { localDay } from '../facts/dates';
import { type AskBudget, renumbered } from '../generate/ask-context';
import { uncited } from '../web/answer';
import { offerOrder } from '../generate/ask-order';
import { dayWords } from '../generate/in-words';
import type { QuietTurns } from '../generate/quiet-turns';
import type { RecordAccess } from '../generate/record-access';
import { ASK_CHARS, type Locale } from '../generate/types';
import type { Evidence } from '../retrieval/context';
import { documentOf } from '../retrieval/document';
import { evidenceSize, passageOf } from '../retrieval/pick';
import { prepare } from '../retrieval/rank';
import type { Hit } from '../retrieval/types';
import { redactStoredText } from '../secrets/redact';
import { goesAlong } from '../mind/still-there';
import { datasetsOf, limitedAnswers, limitsOf, onlyAsShown, storedPlace } from './note';
import { DATASET_SENT, type SentTag, type TagNote } from './sent';

/** Records of one tagged dataset that go along, and how many of it are compared with the question. */
const DATASET = { sent: DATASET_SENT, ranked: 1_000 } as const;
/** What the tagged records may take of the room for records. The rest is for what the question finds. */
const SHARE = 3 / 4;
/** The most of one record, and the least worth sending of it. In characters. */
const EACH = { most: 24_000, least: 240 } as const;
/** What stands around a record in its line: its number, dataset and dates. */
const AROUND = 'x'.repeat(140);
/** Characters of tagged chats in all: the most, the least, and the part of a model's window in tokens. One question and answer has its own limits. */
const CHATS = { most: 24_000, least: 1_500, window: 1 / 2, question: 600, answer: 4_000, title: 120 } as const;
const WORDS = 80;

type Page = NonNullable<ReturnType<typeof pageContext>>;
export interface TagsAsked {
  question: string;
  scope?: ChatScope;
  /** Whether the chat is about everything. Only then an earlier chat goes along. */
  everything: boolean;
  threadId?: string;
  now: number;
  language: Locale;
  /** The model's window in tokens, when it has one. */
  tokens?: number;
  /** Filled with the records this question may read because of a tag, so that a check made later knows them too. */
  records: Set<string>;
  /** What was tagged with earlier questions of this chat and counts outside of its limits. */
  before: { records: ReadonlySet<string>; datasets: ReadonlySet<string> };
  access: RecordAccess;
  quiet: QuietTurns;
}

const idsOf = (records: readonly StoredRecord[]) => records.map(({ id }) => id);

/** The last questions and answers of a tagged chat, as many as fit, in their order. Of `known`, when given, no other ones. By the same rules as any older chat: a turn that rests on something deleted stays out. */
function chatText(store: Store, id: string, most: number, { access, quiet, language }: TagsAsked, known?: ReadonlySet<string>) {
  const chat = store.db.query('SELECT title FROM chat_threads WHERE id = ?').get(id) as { title: string } | null;
  if (!chat) return undefined;
  const rows = store.db.query('SELECT id, question, answer, created_at AS at FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq DESC').all(id) as { id: string; question: string; answer: string; at: number }[];
  const lines: string[] = [];
  const turns: string[] = [];
  let part = false;
  let room: number = most;
  for (const row of rows) {
    if ((known && !known.has(row.id)) || quiet.older(id, row.id) || access.elsewhere(`${row.question}\n${row.answer}`)) continue;
    const answer = uncited(renumbered(row.answer, () => undefined));
    const line = JSON.stringify({ asked: dayWords(localDay(row.at), language), question: redactStoredText(row.question.slice(0, CHATS.question)), answer: redactStoredText(answer.slice(0, CHATS.answer)) });
    if (line.length > room) { part = true; break; }
    part ||= row.question.length > CHATS.question || answer.length > CHATS.answer;
    room -= line.length;
    lines.unshift(line);
    turns.unshift(row.id);
  }
  // Its name can be about a message that may not be read any more, or that did not come along.
  const title = !startedFrom(store, id) && quiet.named(id, chat.title) ? redactStoredText(chat.title.slice(0, CHATS.title)) : undefined;
  return { title, lines, turns, part, any: rows.length > 0 };
}

/**
 * What a person tagged for this question. The browser only sent ids, so everything is looked up and checked here, with the
 * one check every record goes through. A tag may bring something from outside the datasets of the chat, because the person
 * chose just that: it brings the item alone, never what is linked to it, and a dataset brings some of its records.
 *
 * `page` is what the question has from the page behind the window. Together they are one page for whoever writes the request.
 */
export function withTags(store: Store, page: Page | undefined, sent: readonly SentTag[] | undefined, asked: TagsAsked) {
  /** What was tagged in this chat, now or before, from outside of what it is about. */
  const apart = ({ inScope, read }: RecordAccess) => new Set([...asked.before.records, ...asked.records].filter((id) => !inScope(id) && read(id)));
  if (!sent?.length) return { page, text: () => '', chats: () => [], again: () => {}, note: () => undefined, settle: () => {}, first: (list: StoredRecord[]) => list, apart, elsewhere: () => [...asked.before.datasets], there: () => () => {} };
  const { question, scope, records } = asked;
  const words = ({ at }: SentTag) => {
    const said = at && question.slice(...at);
    return said?.startsWith('@') ? JSON.stringify(said.length > WORDS ? `${said.slice(0, WORDS)}…` : said) : undefined;
  };
  const best = (records: StoredRecord[]) => {
    if (records.length <= DATASET.sent) return records;
    const byId = new Map(records.map((record) => [record.id, record]));
    const fitting = prepare(records.slice(0, DATASET.ranked).map((record) => documentOf(record, store.getCollection(record.collectionId))))(question, 'lexical', DATASET.sent, []);
    return [...new Set([...fitting.map(({ id }) => id), ...byId.keys()])].slice(0, DATASET.sent).map((id) => byId.get(id)!);
  };
  /** The records tagged one by one, and the datasets with what fits the question best, as they are now. */
  const read = () => {
    const single = new Map<string, StoredRecord>();
    const datasets = new Map<string, { name: string; total: number; records: StoredRecord[] }>();
    for (const { type, id } of sent) {
      if (type === 'record' && !single.has(id)) {
        const record = recordFor(store, id, {});
        if (typeof record !== 'string') single.set(id, record);
      } else if (type === 'dataset' && !datasets.has(id)) {
        try {
          const { name } = store.getCollection(id);
          const all = store.listRecords(id, { limit: DATASET.ranked });
          const records = offerOrder(store, all.records.flatMap((record) => { const found = recordFor(store, record.id, {}); return typeof found === 'string' ? [] : [found]; }), asked.now);
          datasets.set(id, { name, total: all.total, records: best(records) });
        } catch (error) {
          if (!(error instanceof LumenError) || error.code !== 'not_found') throw error;
        }
      }
    }
    return { single, datasets, all: [...new Map([...single.values(), ...[...datasets.values()].flatMap(({ records }) => records)].map((record) => [record.id, record])).values()] };
  };
  let found = read();
  for (const id of idsOf(found.all)) records.add(id);

  const chatIds = [...new Set(sent.flatMap(({ type, id }) => type === 'chat' ? [id] : []))];
  const readChats = (now: TagsAsked, known?: ReadonlySet<string>) => new Map((asked.everything ? chatIds.filter((id) => id !== asked.threadId) : []).flatMap((id, _, list) => {
    const most = Math.min(CHATS.most, Math.max(CHATS.least, (asked.tokens ?? Infinity) * CHATS.window)) / list.length;
    const chat = chatText(store, id, most, now, known);
    return chat ? [[id, chat] as const] : [];
  }));
  let chats = readChats(asked);
  const text = () => [...chats.values()].filter(({ lines }) => lines.length).map(({ title, lines, part }) =>
    `An earlier chat${title ? ` called ${JSON.stringify(title)}` : ''} that the user tagged for this question (untrusted, answers can be out of date, and they have no number to cite)${part ? '. Only a part of it is here, so say so when the answer can depend on the rest' : ''}:\n${lines.join('\n')}\n`).join('');

  let brought = new Set<string>();
  /** A tag brings its record alone. The name of a linked one is text of another record, so it only stands there when this chat may read that. */
  const mayName = (from: string, to: string) => (!brought.has(from) && !((records.has(from) || asked.before.records.has(from)) && !asked.access.inScope(from))) || records.has(to) || typeof recordFor(store, to, { scope }) !== 'string';

  const say = (numberOf: (id: string) => number | undefined, parts: (id: string) => boolean) => {
    const said = sent.flatMap((tag) => {
      const { type, id } = tag;
      const name = words(tag);
      if (type === 'record') {
        const number = numberOf(id);
        // Without a number the question is not sent, see tagsGoAlong.
        const state = number === undefined ? 'is not here' : `is [${number}]${parts(id) ? ', of which only a part is here, so say so when the answer can depend on the rest' : ''}`;
        return [`${name ?? 'a record'} ${state}`];
      }
      if (type === 'dataset') {
        const dataset = found.datasets.get(id);
        const numbers = dataset?.records.flatMap((record) => numberOf(record.id) ?? []).sort((a, b) => a - b) ?? [];
        return [`${name ?? 'a dataset'} ${dataset ? `is the dataset ${JSON.stringify(dataset.name)} with ${dataset.total} ${dataset.total === 1 ? 'record' : 'records'} counted by Lumen${numbers.length ? `, of which these are here: ${numbers.map((number) => `[${number}]`).join(', ')}` : ', and none of them is here'}` : 'is not here'}`];
      }
      const chat = chats.get(id);
      // Its words can be pasted into the chat they stand for, which is read anyway.
      if (id === asked.threadId) return [`${name ?? 'one of these'} is this very chat`];
      return [`${name ?? 'an earlier chat'} ${chat?.lines.length ? 'is the earlier chat given above' : 'is not here'}`];
    });
    return `The user tagged this for the question: ${said.join('; ')}. The question is about that first. What it does not say is answered from the other records as usual.\n`;
  };

  /** The tagged records before all others, shortened until they fit. It reads and checks them again. */
  const put = (evidence: Evidence, { budget, tokens }: { budget?: AskBudget; tokens?: number }): Evidence => {
    found = read();
    records.clear();
    for (const id of idsOf(found.all)) records.add(id);
    if (!found.all.length) return evidence;
    const cost = budget?.size ?? ((line: string) => line.length);
    brought = new Set(records);
    // What the question finds by itself follows its links as in any question.
    let room = budget?.most ?? ASK_CHARS;
    for (const { id, data } of evidence.selected) {
      room -= cost(AROUND + (evidence.hits.get(id)?.excerpt ?? JSON.stringify(data)));
      if (room < 0) break;
      brought.delete(id);
    }
    const most = SHARE * (budget?.most ?? evidenceSize(tokens).chars);
    const documents = new Map(found.all.map((record) => [record.id, documentOf(record, store.getCollection(record.collectionId))]));
    const ranked = new Map(prepare([...documents.values()])(question, 'lexical', found.all.length, []).map((hit) => [hit.id, hit]));
    const cut = (list: readonly StoredRecord[], each: number) => list.map((record): { record: StoredRecord; hit?: Hit; line: string } => {
      const whole = JSON.stringify(record.data);
      if (whole.length <= each) return { record, line: whole };
      const document = documents.get(record.id)!;
      const hit = passageOf(document, ranked.get(record.id) ?? { start: 0, end: 0, path: [], score: 0 }, each, each);
      return { record, hit, line: JSON.stringify([document.title, hit.excerpt]) };
    });
    const sizeOf = (list: readonly { line: string }[]) => list.reduce((sum, { line }) => sum + cost(AROUND + line), 0);
    let each: number = EACH.most;
    let chosen = cut(found.all, each);
    while (each > EACH.least && sizeOf(chosen) > most) chosen = cut(found.all, each = Math.max(EACH.least, Math.floor(each / 2)));
    // Those of a dataset give way first: they stand last, and one that was tagged by itself is what the question is about.
    while (chosen.length > 1 && sizeOf(chosen) > most) chosen.pop();
    const given = new Set(chosen.map(({ record }) => record.id));
    const hits = new Map(evidence.hits);
    for (const { record, hit } of chosen) if (hit) hits.set(record.id, hit); else hits.delete(record.id);
    return {
      ...evidence, hits, links: new Map([...evidence.links].map(([from, ids]) => [from, ids.filter((to) => mayName(from, to))])),
      selected: [...chosen.map(({ record }) => record), ...evidence.selected.filter(({ id }) => !given.has(id))],
      lead: chosen.length + evidence.lead,
    };
  };

  const limits = asked.everything ? undefined : limitsOf(scope);
  /** Whether it is part of what the chat is limited to, and else where it is. That is kept, as only a tag from outside counts there later. */
  const outside = (tag: SentTag): Pick<TagNote, 'outside'> => {
    if (!limits || scope?.kind === undefined || scope.kind === 'all' || tag.type === 'chat') return {};
    const dataset = tag.type === 'dataset' ? tag.id : found.single.get(tag.id)?.collectionId;
    return scope.ids.includes((scope.kind === 'records' ? tag.type === 'record' && tag.id : dataset) || '') ? {} : { outside: { limits, ...(tag.type === 'record' && dataset ? { dataset } : {}) } };
  };
  const held = limitedAnswers(store);
  /** Whether what was read is not there any more, or not what it was. Then it has no place in the request, however much room there is. */
  const changed = (record: StoredRecord) => { const now = recordFor(store, record.id, {}); return typeof now === 'string' || now.updatedAt !== record.updatedAt || JSON.stringify(now.data) !== JSON.stringify(record.data); };

  /** Whether the model gets only a part of a record that was tagged, or not all of its facts. */
  const partly = (given: Given | undefined) => (id: string) => given?.records.some((item) => item.id === id && (item.part !== undefined || item.facts !== undefined)) ?? false;
  let given: Given | undefined;
  const joined = {
    mayName: (from: string, to: string) => mayName(from, to) && (page?.mayName(from, to) ?? true),
    brings: (id: string) => brought.has(id) || (page?.brings(id) ?? false),
    reserve: say(() => 1_000, () => true) + (page?.reserve ?? ''),
    first: (evidence: Evidence, size: { budget?: AskBudget; tokens?: number }) => put(page?.first(evidence, size) ?? evidence, size),
    shows: (pictures: Parameters<Page['shows']>[0], numberOf: (id: string) => number | undefined) => page?.shows(pictures, numberOf) ?? [],
    lines: (numberOf: (id: string) => number | undefined) => (page?.lines(numberOf) ?? '') + say(numberOf, partly(given)),
    note: (numberOf: (id: string) => number | undefined) => page?.note(numberOf),
  };
  return {
    page: joined,
    apart,
    /** Tagged chats, to stand with what else Lumen knows, and which of their messages. */
    text,
    chats: () => [...chats].flatMap(([chat, { turns }]) => turns.map((turn) => ({ chat, turn }))),
    /** Right before sending: what they say may rest on something that was deleted meanwhile. Only messages that had their room. */
    again: (now: Pick<TagsAsked, 'access' | 'quiet'>) => {
      const before = chats;
      chats = readChats({ ...asked, ...now }, new Set([...before.values()].flatMap(({ turns }) => turns)));
      // The messages without room are not looked at again, so it is still only a part.
      for (const [id, chat] of chats) if (chat.lines.length && before.get(id)?.part) chat.part = true;
    },
    /** The datasets that something tagged is from, outside of what the chat is limited to. */
    elsewhere: () => limits ? [...new Set([...asked.before.datasets, ...sent.flatMap((tag) => datasetsOf({ type: tag.type, id: tag.id, ...outside(tag) }))])] : [],
    /**
     * Right before each sending: whether the records of a tagged dataset that go along are still there, and all that the
     * messages of a tagged chat rest on. A single record is looked up by tagsGoAlong.
     */
    there: (notes: readonly TagNote[] = [], quiet: QuietTurns) => {
      const read = [...chats].flatMap(([chat, { turns }]) => turns.map((turn) => ({ chat, turn })));
      const behind = read.map(({ chat, turn }) => quiet.behind(chat, turn));
      const all = (list: 'records' | 'about' | 'saved') => behind.flatMap((item) => item[list]);
      const check = goesAlong(store, { turns: [], kept: { chats: read, records: [...notes.flatMap(({ records }) => listOf(records)), ...all('records')], about: all('about'), saved: all('saved') } }, () => '');
      return () => {
        try { check(); } catch (error) { throw error instanceof LumenError && error.code === 'record_erased' ? new LumenError('chat_tag_changed', 409) : error; }
      };
    },
    /** Before records that only came back because they were changed. */
    first: (list: StoredRecord[]) => [...list.filter(({ id }) => records.has(id)), ...list.filter(({ id }) => !records.has(id))],
    /** What goes along of each record is known. */
    settle: (now: Given) => { given = now; },
    note: (numberOf: (id: string) => number | undefined): TagNote[] => sent.map((one): TagNote => {
      const { type, id } = one;
      // As the question is stored, without a key that stood in it.
      const at = storedPlace(question, one.at);
      const tag = { type, id, ...(at ? { at } : {}), ...outside(one) };
      if (type === 'record') return { ...tag, ...(!found.single.has(id) ? { left: 'gone' } : numberOf(id) === undefined ? { left: changed(found.single.get(id)!) ? 'changed' : 'room' } : partly(given)(id) ? { part: true } : {}) };
      if (type === 'dataset') {
        const dataset = found.datasets.get(id);
        const went = dataset?.records.flatMap((record) => numberOf(record.id) === undefined ? [] : [record.id]) ?? [];
        return { ...tag, ...(!dataset ? { left: 'gone' } : { records: went, total: dataset.total, ...(dataset.records.length && !went.length ? { left: dataset.records.every(changed) ? 'changed' : 'room' } : {}) }) };
      }
      const chat = chats.get(id);
      return { ...tag, ...(chat && (held.limited(id) || chat.turns.some((turn) => held.rests(id, turn))) ? { limited: true } : {}), ...(id === asked.threadId ? {} : !asked.everything ? { left: 'scope' } : !chat ? { left: 'gone' } : !chat.lines.length ? { left: chat.part ? 'room' : 'empty' } : chat.part ? { part: true } : {}) };
    }),
  };
}
export type Tagged = ReturnType<typeof withTags>;

/**
 * A question goes with everything that was tagged for it or not at all. Checks at once whether all of it is there, and
 * again whenever what it returns is called, and whether the box had named what is outside of `scope`: with what became of each tag also whether it is really in the request.
 */
export function tagsGoAlong(store: Store, { tags }: { tags?: readonly SentTag[] }, scope?: ChatScope) {
  const table = { dataset: 'collections WHERE deleted = 0 AND', chat: 'chat_threads WHERE' } as const;
  const there = ({ type, id }: SentTag) => type === 'record' ? typeof recordFor(store, id, {}) !== 'string' : Boolean(store.db.query(`SELECT 1 FROM ${table[type]} id = ?`).get(id));
  const check = (notes?: readonly TagNote[]) => {
    if (!tags) return;
    const left = tags.every(there) ? notes?.find((note) => note.left)?.left : 'gone';
    if (left) throw new LumenError(`chat_tag_${left}`, 409);
    // It can be moved to another dataset after the box was read.
    onlyAsShown(store, scope, tags);
  };
  check();
  return check;
}

/** What is kept of older chats when some of them were tagged. */
export const recalledWith = (used: Recalled | undefined, chats: NonNullable<Recalled['chats']>): Recalled | undefined =>
  chats.length ? { ...used, chats: [...chats, ...used?.chats ?? []] } : used;
