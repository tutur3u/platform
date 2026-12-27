import type { Store, StoredRecord } from '../db/store';
import { LumenError } from '../errors';
import type { AskBudget } from '../generate/ask-context';
import { dayWords } from '../generate/in-words';
import type { Locale } from '../generate/types';
import { offerOrder } from '../generate/ask-order';
import { ASK_CHARS } from '../generate/types';
import type { Evidence } from '../retrieval/context';
import { documentOf } from '../retrieval/document';
import { evidenceSize, passageOf } from '../retrieval/pick';
import { prepare } from '../retrieval/rank';
import type { Hit } from '../retrieval/types';
import { type Limits, recordFor, type Refusal } from './check';
import type { ModelPicture } from '../generate/types';
import { nativeKind } from '../chat-files/native';
import { filesLine, heldOf, type Told } from '../chat-files/told';
import type { Native } from '../chat-files/types';
import { withoutSecrets } from './note';
import { calendarRows, pageRows } from './rows';
import { PAGE_LINKED, PAGE_SETTING, PAGE_TEXT, type PageNote, type PageRef } from './types';

/** How many records of a page go along: what was picked, what a filter leaves, a whole dataset, and what is linked to the one open. */
const MOST = { picked: 40, narrowed: 20, dataset: 8, linked: PAGE_LINKED, neighbours: 50, ranked: 1_000 } as const;
/** The page takes at most this share of the room for records, so there is always place for what the question finds. */
const SHARE = 1 / 2;
/** The most of one record that is open, and the least worth sending of one among many. In characters. */
const EACH = { most: 12_000, file: 24_000, least: 240 } as const;
/** What stands around a record in its line: its number, dataset and dates. */
const AROUND = 'x'.repeat(140);
/** How many repeating entries of a calendar have their days written out, and how many days each, so the line stays short. */
const REPEATING = { entries: 12, days: 5 } as const;
/** Names and values of filters, so the lines stay short whatever was typed. */
const VALUE = 60;

const idsOf = (records: readonly StoredRecord[]) => records.map(({ id }) => id);
export const usesPage = (store: Store, page: PageRef) => page.kind === 'files' || store.getSetting(PAGE_SETTING) !== 'false';

const REFUSED = { gone: 'chat_tag_gone', scope: 'chat_tag_scope', organization: 'chat_tag_organization' } as const;
/**
 * A question about records that the person tagged goes with all of them or not at all. Checks at once, and again whenever
 * what it returns is called: with the numbers of a request also whether each of them is really in it.
 */
export function tagsGoAlong(store: Store, { page, tagged }: { page?: PageRef; tagged?: boolean }, scope: Limits['scope']) {
  const check = (numberOf?: (id: string) => number | undefined, lens?: Limits['lens']) => {
    if (!tagged) return;
    if (page?.kind !== 'record' && page?.kind !== 'selected') throw new LumenError('invalid_request');
    if (!usesPage(store, page)) throw new LumenError('chat_tag_off', 409);
    for (const id of page.kind === 'record' ? [page.id] : page.ids) {
      const found = recordFor(store, id, { scope, lens });
      if (typeof found === 'string') throw new LumenError(REFUSED[found], 409);
      if (numberOf && numberOf(id) === undefined) throw new LumenError('chat_tag_room', 409);
    }
  };
  check();
  return check;
}

const quoted = (text: string) => JSON.stringify(text.length > VALUE ? `${text.slice(0, VALUE)}…` : text);

/** [1], [2], [5] to [12]: those that follow each other are written as one, and of very many only the first. */
function numbers(list: readonly number[]) {
  const runs: [number, number][] = [];
  for (const n of [...new Set(list)].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && last[1] === n - 1) last[1] = n; else runs.push([n, n]);
  }
  const said = runs.flatMap(([from, to]) => to - from > 1 ? [`[${from}] to [${to}]`] : from === to ? [`[${from}]`] : [`[${from}]`, `[${to}]`]);
  return `${said.slice(0, MOST.picked).join(', ')}${said.length > MOST.picked ? ' and others' : ''}`;
}

/** `all` are the ids on the page that may be read, `records` those of them that go along, `refused` the others and why. */
interface Found { all: string[]; refused: [id: string, why: Refusal][]; records: StoredRecord[]; linked: StoredRecord[]; total: number; left: NonNullable<PageNote['left']>; days?: ReadonlyMap<string, string[]> }
const NOTHING: Found = { all: [], refused: [], records: [], linked: [], total: 0, left: {} };

/**
 * What the person has in front of them while they ask. The browser only sent ids and filters, so everything is read and
 * checked here, with the rules of any other question. It adds to what the question finds and never limits it.
 *
 * In: the page, and what this question may read. Out: undefined without a page or with the switch off, otherwise
 * - `reserve`: the longest its lines can get, for working out how much room is left;
 * - `first`: the evidence with the page's records before the others. It reads and checks them again, so call it right before sending;
 * - `lines`: what goes into the last message, empty when nothing of the page may be read;
 * - `mayName`: whether a record may be sent with the name of another one, in a field that links to it or as whose it is;
 * - `note`: ids for the answer's details.
 * `numberOf` gives the number a record has in the conversation.
 */
export function pageContext(store: Store, page: PageRef | undefined, question: string, limits: Limits, now: number, language: Locale = 'en') {
  if (!page || !usesPage(store, page)) return undefined;
  const narrowed = page.kind === 'dataset' && Boolean(page.q || page.tag || page.status || Object.keys(page.f ?? {}).length);
  const rank = (records: readonly StoredRecord[], most: number) => records.length < 2 ? []
    : prepare(records.slice(0, MOST.ranked).map((record) => documentOf(record, store.getCollection(record.collectionId))))(question, 'lexical', most, []);
  /** Those that fit the question first, then in the order given. */
  const best = (records: StoredRecord[], most: number) => {
    if (records.length <= most) return records;
    const byId = new Map(records.map((record) => [record.id, record]));
    return [...new Set([...rank(records, most).map(({ id }) => id), ...byId.keys()])].slice(0, most).map((id) => byId.get(id)!);
  };

  const read = (): Found => {
    if (!usesPage(store, page)) return NOTHING;
    const left: Found['left'] = {};
    const refused: Found['refused'] = [];
    const allowed = (id: string) => {
      const found = recordFor(store, id, limits);
      if (typeof found !== 'string') return [found];
      left[found] = (left[found] ?? 0) + 1;
      refused.push([id, found]);
      return [];
    };
    if (page.kind === 'calendar') {
      const rows = calendarRows(store, page.from, page.to);
      const records = rows.flatMap(({ id }) => allowed(id));
      return { all: idsOf(records), refused, records: best(records, MOST.picked), linked: [], total: rows.length, left, days: new Map(rows.flatMap(({ id, days }) => days ? [[id, days] as const] : [])) };
    }
    if (page.kind !== 'dataset') {
      const ids = [...new Set(page.kind === 'record' ? [page.id] : page.ids)];
      const records = ids.flatMap(allowed);
      const total = Math.max(page.kind === 'record' ? 1 : page.kind === 'files' ? 0 : page.of ?? 0, ids.length);
      if (records.length !== 1 || ids.length !== 1 || page.kind === 'files') return { all: idsOf(records), refused, records: best(records, MOST.picked), linked: [], total, left };
      // What is linked to the one record in front of the person answers "who else is involved?". Refused ones are not on the page.
      const near = store.links.neighbours(ids, MOST.neighbours).flatMap((id) => { const found = recordFor(store, id, limits); return typeof found === 'string' ? [] : [found]; });
      return { all: idsOf(records), refused, records, linked: best(near.filter(({ id }) => id !== ids[0]), MOST.linked), total, left };
    }
    try {
      const rows = pageRows(store, page.dataset, page);
      const records = rows.flatMap(({ id }) => allowed(id));
      return { all: idsOf(records), refused, records: best(offerOrder(store, records, now), narrowed ? MOST.narrowed : MOST.dataset), linked: [], total: rows.length, left };
    } catch (error) {
      if (error instanceof LumenError && error.code === 'not_found') return { ...NOTHING, left: { gone: 1 } };
      throw error;
    }
  };

  let found = read();
  /** Files of which `first` could not send everything. */
  let parts: string[] = [];
  /** Files whose picture goes along, in the order of their numbers. */
  let seen: string[] = [];
  /** Files that go along as they are. */
  let whole: string[] = [];
  const kinds = new Map<string, Native>();
  const dataset = () => page.kind === 'dataset' && page.dataset !== undefined ? store.getCollection(page.dataset) : undefined;
  /** What a list is narrowed to, in its own words. They were typed by someone, so they are quoted. */
  const filters = () => {
    if (page.kind !== 'dataset') return '';
    const fields = new Map(dataset()?.fields.map(({ key, label }) => [key, label]));
    // The value of a linked field is another record. One the chat may not read is not pointed to, not even by its id.
    const links = new Set(dataset()?.fields.flatMap(({ key, type }) => type === 'relation' ? [key] : []));
    const { scope } = limits;
    // The list of all records can be narrowed to datasets, and those of a limited chat are the only ones it hears of.
    const datasets = !dataset() && scope?.kind === 'collections' ? new Set(scope.ids) : undefined;
    const hidden = (key: string, any?: readonly string[]) => (links.has(key) && any?.some((id) => id && recordFor(store, id, { scope }) === 'scope'))
      || (datasets && key === 'collection' && any?.some((id) => id && !datasets.has(id)));
    const said = [
      ...(page.q ? [`search ${quoted(page.q)}`] : []), ...(page.tag ? [`tag ${quoted(page.tag)}`] : []), ...(page.status ? [`status ${page.status}`] : []),
      ...Object.entries(page.f ?? {}).map(([key, { in: any, from, to, text }]) => hidden(key, any) ? 'a filter that is not named here' : `${quoted(fields.get(key) ?? key)}${any ? ` is ${any.slice(0, 3).map((value) => value ? quoted(value) : 'empty').join(' or ')}` : ''}${
        text ? ` has ${quoted(text)}` : ''}${from ? ` from ${quoted(from)}` : ''}${to ? ` to ${quoted(to)}` : ''}`),
    ];
    return said.length ? `, showing only: ${said.slice(0, 4).join('; ')}` : '';
  };
  /** The days a repeating entry falls on: its record only names the first one. */
  const repeats = (numberOf: (id: string) => number | undefined) => found.all.flatMap((id) => {
    const [days, number] = [found.days?.get(id), numberOf(id)];
    return days && number !== undefined ? [`[${number}] on ${days.slice(0, REPEATING.days).map((day) => dayWords(day, language)).join('; ')}${days.length > REPEATING.days ? ` and ${days.length - REPEATING.days} more days` : ''}`] : [];
  }).slice(0, REPEATING.entries).join('; ');
  const calendar = ({ from, to }: { from: string; to: string }, own: readonly number[], total: number, some: string, days: string) => {
    const week = Date.parse(to) - Date.parse(from) < 7 * 86_400_000;
    return `This question was asked on the calendar, which shows ${dayWords(from, language)} to ${dayWords(to, language)}${own.length ? `, with ${total} ${total === 1 ? 'entry' : 'entries'} (${some}${numbers(own)})` : ' and has no entries there'}. "Here", "these days" and "this ${week ? 'week' : 'month'}" mean those days.${days ? ` Days of those that repeat: ${days}.` : ''}`;
  };
  const say = (own: readonly number[], linked: readonly number[], days: string, files: readonly Told[] = []) => {
    // An empty week is an answer too, unless what is in it had to be left out.
    if (!own.length && (page.kind !== 'calendar' || found.total)) return '';
    // What was refused is left out without a word here. The person sees it in the details.
    const total = found.total - Object.values(found.left).reduce((sum, n) => sum + n, 0);
    const some = own.length < total ? `${own.length} of ${total} are shown: ` : '';
    const what = page.kind === 'files' ? filesLine(files, total, numbers) : page.kind === 'calendar' ? calendar(page, own, total, some, days) : page.kind === 'dataset' ? `This question was asked on a page with ${total} ${total === 1 ? 'record' : 'records'}${dataset() ? ` of the dataset ${quoted(dataset()!.name)}` : ''}${filters()} (${some}${numbers(own)}). "This", "these", "here" and the like mean that page. Counted by Lumen for that page: ${total}.${page.cut ? ` A search text was too long and only its first ${PAGE_TEXT} characters count here, so the page can have shown fewer.` : ''}`
      : page.kind === 'record' || total === 1 ? `This question was asked with record ${numbers(own)} open. "This", "it", "here" and the like mean that record.`
        : `This question was asked with ${total} records ${page.kind === 'selected' ? 'selected' : 'highlighted on a graph'} (${some}${numbers(own)}). "This", "these", "they" and the like mean those records.`;
    return `${what}${linked.length ? ` Linked to it: ${numbers(linked)}.` : ''} If the question names something else, answer it from all records as usual.\n`;
  };

  const filesAt = (numberOf: (id: string) => number | undefined, held = (record: StoredRecord) => parts.includes(record.id) ? 'start' as const : heldOf(store, record)): Told[] =>
    page.kind !== 'files' ? [] : found.records.flatMap((record) => { const number = numberOf(record.id); return number === undefined ? [] : [{ number, held: held(record), ...(seen.includes(record.id) ? { seen: true } : {}), ...(whole.includes(record.id) ? { whole: kinds.get(record.id)! } : {}) }]; });

  /** Records that the question alone would not have sent. */
  let brought = new Set<string>();
  /**
   * The name of a linked record is text of its own dataset. In a chat about some datasets the page brings no name from
   * another one: only what the question finds by itself follows links as in any question.
   */
  const mayName = (from: string, to: string) => !brought.has(from) || typeof recordFor(store, to, { scope: limits.scope }) !== 'string';
  return {
    mayName,
    /** Whether a record goes along only because of the page. Known once `first` was called. */
    brings: (id: string) => brought.has(id),
    /** Long numbers stand for the ones nobody knows yet. */
    reserve: say(found.all.slice(0, MOST.picked + 1).map((_, index) => 1_000 + 2 * index), found.linked.map((_, index) => 5_000 + 2 * index), repeats(() => 1_000),
      filesAt(() => 1_000, (record) => heldOf(store, record) === 'nothing' ? 'nothing' : 'start')),
    first(evidence: Evidence, { budget, tokens }: { budget?: AskBudget; tokens?: number }): Evidence {
      found = read();
      const own = [...found.records, ...found.linked];
      brought = new Set(own.map(({ id }) => id));
      if (!own.length) return evidence;
      const cost = budget?.size ?? ((line: string) => line.length);
      let room = budget?.most ?? ASK_CHARS;
      for (const { id, data } of evidence.selected) {
        room -= cost(AROUND + (evidence.hits.get(id)?.excerpt ?? JSON.stringify(data)));
        if (room < 0) break;
        brought.delete(id);
      }
      const most = SHARE * Math.min(budget?.most ?? Infinity, budget ? Infinity : evidenceSize(tokens).chars);
      const documents = new Map(own.map((record) => [record.id, documentOf(record, store.getCollection(record.collectionId))]));
      const ranked = new Map(prepare([...documents.values()])(question, 'lexical', own.length, []).map((hit) => [hit.id, hit]));
      /** Every record at most `each` long: as it is when it is short, otherwise the part that fits the question or its start. */
      const cut = (each: number) => own.map((record): { record: StoredRecord; hit?: Hit; line: string } => {
        const whole = JSON.stringify(record.data);
        if (whole.length <= each) return { record, line: whole };
        const hit = passageOf(documents.get(record.id)!, ranked.get(record.id) ?? { start: 0, end: 0, path: [], score: 0 }, each, each);
        return { record, hit, line: JSON.stringify([documents.get(record.id)!.title, hit.excerpt]) };
      });
      const sizeOf = (parts: readonly { line: string }[]) => parts.reduce((sum, { line }) => sum + cost(AROUND + line), 0);
      let each: number = page.kind === 'files' ? EACH.file : EACH.most;
      let chosen = cut(each);
      while (each > EACH.least && sizeOf(chosen) > most) chosen = cut(each = Math.max(EACH.least, Math.floor(each / 2)));
      // The question still finds those that fit it by itself.
      while (chosen.length > 1 && sizeOf(chosen) > most) chosen.pop();
      parts = page.kind === 'files' ? chosen.filter(({ record, hit }) => hit || heldOf(store, record) === 'start').map(({ record }) => record.id) : [];
      const given = new Set(chosen.map(({ record }) => record.id));
      const hits = new Map(evidence.hits);
      for (const { record, hit } of chosen) if (hit) hits.set(record.id, hit); else hits.delete(record.id);
      return {
        ...evidence, hits, links: new Map([...evidence.links].map(([from, ids]) => [from, ids.filter((to) => mayName(from, to))])), selected: [...chosen.map(({ record }) => record), ...evidence.selected.filter(({ id }) => !given.has(id))],
        lead: evidence.lead && evidence.lead + chosen.length,
      };
    },
    /** Which of these pictures and files go along: only those of files that were read and checked for this question. Call it after `first`. */
    shows(pictures: ReadonlyMap<string, Pick<ModelPicture, 'mime'>>, numberOf: (id: string) => number | undefined) {
      const read = page.kind === 'files' ? idsOf(found.records).filter((id) => pictures.has(id) && numberOf(id) !== undefined) : [];
      read.sort((a, b) => numberOf(a)! - numberOf(b)!);
      const picture = (id: string) => pictures.get(id)!.mime.startsWith('image/');
      [seen, whole] = [read.filter(picture), read.filter((id) => !picture(id))];
      for (const id of whole) kinds.set(id, nativeKind(pictures.get(id)!.mime)!);
      return [...seen, ...whole];
    },
    lines(numberOf: (id: string) => number | undefined) {
      const at = (ids: readonly string[]) => ids.flatMap((id) => numberOf(id) ?? []);
      return say(at(found.all), at(idsOf(found.linked)), repeats(numberOf), filesAt(numberOf));
    },
    note(numberOf: (id: string) => number | undefined): PageNote {
      const sent = (ids: readonly string[]) => ids.filter((id) => numberOf(id) !== undefined);
      const linked = sent(idsOf(found.linked));
      // The page did not bring these, but the question can still reach one by a link. Then it was read, and nothing else is true.
      const also = found.refused.filter(([id]) => numberOf(id) !== undefined);
      const left = { ...found.left };
      for (const [, why] of also) if (!(left[why] = left[why]! - 1)) delete left[why];
      return {
        kind: page.kind, ...(page.kind === 'dataset' && page.dataset !== undefined ? { dataset: page.dataset } : {}), ...(narrowed ? { narrowed } : {}),
        ...(page.kind === 'dataset' && page.cut ? { cut: true } : {}),
        records: [...sent(found.all), ...also.map(([id]) => id)], ...(linked.length ? { linked } : {}), ...(sent(parts).length ? { parts: sent(parts) } : {}), ...(seen.length ? { seen } : {}), ...(whole.length ? { whole } : {}), total: found.total, asked: withoutSecrets(page),
        ...(Object.keys(left).length ? { left } : {}),
      };
    },
  };
}
