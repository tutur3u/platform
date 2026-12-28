import { askFacts, holdsNow } from '../facts/ask';
import { changesForAsk } from '../facts/changes';
import type { Period } from '../facts/when';
import type { Hit } from '../retrieval/types';
import type { LinkedRecord } from '../db/links';
import type { Store, StoredRecord } from '../db/store';
import { LumenError } from '../errors';
import { ORGANIZATIONS } from '../mind/types';
import { NAMES_ARE_DATA, type OrganizationLens } from '../profile/lens';
import { offerOrder } from './ask-order';
import { MISSING_CHARS, type MissingFacts, undecidedLine } from './ask-totals';
import { wordsInside } from './in-words';
import { listed, recordWriter } from './record-line';
import { ANSWER_CHARS, ASK_CHARS, type Locale } from './types';

export const ASK = { question: 2_000, records: 200, /** Records a text search reads; the ranker's own limit. */ searched: 1_000, chars: ASK_CHARS } as const;

/** How much of the records may be sent, in whatever `size` counts. */
export interface AskBudget { most: number; size: (line: string) => number }
export const inCharacters: AskBudget = { most: ASK.chars, size: (line) => line.length };

/**
 * The first records fit the question best, so their facts come with them. The facts of the others wait until every
 * record has its place, unless the question names a time: then the facts are what it asks for.
 */
const FIRST = 10;

export type AskSource = LinkedRecord & { linked: boolean; passage?: { start: number; end: number; updatedAt: number; collectionUpdatedAt: number } };

export function askRecords(store: Store, ids: readonly string[], collectionId?: string) {
  const records: StoredRecord[] = [];
  for (const id of new Set(ids)) {
    try {
      const record = store.getRecord(id);
      if (!collectionId || record.collectionId === collectionId) records.push(record);
    } catch (error) {
      if (!(error instanceof LumenError) || error.code !== 'not_found') throw error;
    }
  }
  return records;
}

/** Each record once, in the order first seen. */
export const mergeRecords = (...lists: StoredRecord[][]) => [...new Map(lists.flat().map((record) => [record.id, record])).values()];

/** The records of the collections that are closest to today, from each collection in turn. */
export function newestRecords(store: Store, collections: readonly { id: string }[], limit: number, now: number) {
  return offerOrder(store, collections.flatMap(({ id }) => store.listRecords(id, { limit: Math.max(limit, ASK.searched) }).records), now).slice(0, limit);
}

/** Records of earlier questions that take part in this one without being sent again. */
export interface Conversed {
  holds: (record: StoredRecord) => boolean;
  /** New records to take from the links of those. */
  links: ReadonlyMap<string, readonly string[]>;
}

/** Chooses the records of a question that fit, and how much of their facts and changes. The lines are written again from `sent` when they go out. */
export function askContext(store: Store, base: StoredRecord[], collectionId?: string, expandLinks: boolean | ReadonlyMap<string, readonly string[]> = true, hits?: ReadonlyMap<string, Hit>, budget = inCharacters,
  time: { periods: Period[]; changed: ReadonlySet<string>; /** How many of `base` get their place before any facts or changes do. */ lead?: number; language?: Locale } = { periods: [], changed: new Set() }, lens?: OrganizationLens,
  /** What the conversation has already. */
  conversation?: Conversed,
  /** Whether the first record may be sent with the name of the second, in a field that links to it or as whose it is. */ mayName: (from: string, to: string) => boolean = () => true) {
  const numbered: AskSource[] = [];
  const lines: string[] = [];
  /** For each record: whose link led to it, and how much of its facts and changes fits. */
  const detail: { from?: string; facts?: number; changes?: number }[] = [];
  const baseIds = new Set(base.map((record) => record.id));
  const included = new Set<string>();
  const { line: write } = recordWriter(store, { collectionId, lens });
  let used = 0;
  /** What a line of Lumen's own takes. Its one instruction is counted with the others, not with the records. */
  const taken = (line: string) => budget.size(line.replace(NAMES_ARE_DATA, ''));
  let membership = '';
  // Facts and changes never take the place of their record, and take at most half of the room.
  let extra = 0;
  let open = !time.lead;
  /** The facts of a record, how many of them are shown, and its line without them. */
  const known = new Map<number, ReturnType<typeof askFacts> & { shown: number; line: string }>();
  /** Whose each line says it is without its facts, the words that decide that, and what it says `now`, with those shown. */
  const whose: { record: StoredRecord; mark: string; sent: string; now: string }[] = [];

  /**
   * Whose a record is once `n` groups of its facts are shown. A fact that holds now can say it too, so the mark would say it
   * twice. One that names another organization can make the mark longer.
   */
  const markWith = (at: number, n: number) => {
    const { record, mark, sent } = whose[at]!;
    if (!lens || !mark || !n) return mark;
    const said = known.get(at)!.groups.slice(0, n).flat().flatMap(({ state, value }) => holdsNow(state) ? [value] : []);
    return lens.about(record, [sent, ...said].join('\n'), (id) => mayName(record.id, id));
  };
  /** Shows the first `n` groups of facts of a record in place of those shown now. More than now only when they fit. */
  const show = (at: number, n: number) => {
    const item = known.get(at)!;
    const mark = markWith(at, n);
    const line = item.line.replace(whose[at]!.mark, () => mark);
    const next = n ? `${line} facts ${JSON.stringify(item.groups.slice(0, n).flat())}` : line;
    const grown = budget.size(next) - budget.size(lines[at]!);
    if (n > item.shown && grown > 0 && (used + grown > budget.most || extra + grown > budget.most / 2)) return false;
    extra += grown;
    used += grown;
    lines[at] = next;
    item.shown = n;
    whose[at]!.now = mark;
    return true;
  };
  const undecidedNow = () => undecidedLine([...known].sort(([a], [b]) => a - b)
    .flatMap(([at, { groups }]) => groups.flatMap(([first, other]) => first && other ? [{ fact: first.fact, at: at + 1 }] : [])), time.language);
  /**
   * What the lines about facts need once facts are shown. Without it records took all of the room, those lines did not fit any
   * more, and the record a question names lost its facts to them.
   */
  const kept = () => [...known.values()].some(({ shown }) => shown) ? budget.size('x'.repeat(MISSING_CHARS)) + taken(undecidedNow()) : 0;
  /** Shows as many facts of a record as fit, `most` at most and never fewer than now. */
  const fill = (at: number, most = Infinity) => {
    for (let n = Math.min(most, known.get(at)!.groups.length); n > known.get(at)!.shown; n -= 1) if (show(at, n)) return;
  };

  /** Puts the changes and facts of a record behind it: as many as fit. */
  const details = (at: number) => {
    const { id } = numbered[at]!;
    if (time.changed.has(id)) {
      const { changes: found, total } = changesForAsk(store, id, time.periods);
      const changes = wordsInside(found, time.language ?? 'en');
      for (let n = changes.length; total > 0 && n >= 0; n -= 1) {
        const next = `${lines[at]}${listed('changes', changes.slice(0, n), total)}`;
        const grown = budget.size(next) - budget.size(lines[at]!);
        if (used + grown > budget.most || extra + grown > budget.most / 2) continue;
        extra += grown;
        used += grown;
        lines[at] = next;
        detail[at]!.changes = n;
        break;
      }
      detail[at]!.changes ??= 0;
    }
    const facts = askFacts(store.db, id, time.periods, undefined, time.language);
    known.set(at, { ...facts, groups: wordsInside(facts.groups, time.language ?? 'en'), shown: 0, line: lines[at]! });
    fill(at);
  };
  const incomplete = () => [...known].filter(([, { shown, total }]) => shown < total).map(([at]) => at).sort((a, b) => a - b);
  /**
   * When facts are missing, every record gets its first one before any record gets more, so that a question about all
   * of them has something of each. Where imports got their records comes last. A question about a time keeps its order.
   */
  let undecided = '';
  const share = () => {
    // Named by code, also those whose facts do not fit: a small model overlooks some of them in a long list.
    undecided = undecidedNow();
    used += taken(undecided);
    if (!incomplete().length && used <= budget.most) return;
    // The line that says what is missing needs room as well.
    used += budget.size('x'.repeat(MISSING_CHARS));
    if (time.periods.length) {
      for (const at of [...known.keys()].sort((a, b) => b - a)) while (used > budget.most && known.get(at)!.shown) show(at, known.get(at)!.shown - 1);
      return;
    }
    for (const at of known.keys()) show(at, 0);
    const order = [...known.keys()].sort((a, b) => Number(known.get(a)!.origins) - Number(known.get(b)!.origins) || a - b);
    for (const at of order) fill(at, 1);
    for (const at of order) fill(at);
  };
  /** Records whose facts come once every record has its place. */
  const later: number[] = [];
  /**
   * The first few bring their facts at once. When the question names a time, facts and changes are part of the answer
   * and stay with every record, but where an import got a record is not.
   */
  const settle = (at: number) => {
    const { id } = numbered[at]!;
    const now = time.periods.length ? time.changed.has(id) || !askFacts(store.db, id, time.periods).origins : at < FIRST;
    if (now) details(at);
    else later.push(at);
  };
  const leadDetails = () => {
    if (open) return;
    open = true;
    for (let at = 0; at < numbered.length; at += 1) settle(at);
  };

  // A linked field is only named when it leads to nothing this question may not read: a record that was not chosen while
  // links are not followed, one more link away, one that `mayName` refuses, or one about an organization the question
  // leaves out, unless only its name is said.
  const readable = (from: string, linked: boolean) => (id: string, name = false) => baseIds.has(id)
    || (!linked && Boolean(expandLinks) && mayName(from, id) && (name || !lens?.out(store.getRecord(id))));

  const add = (record: StoredRecord, linkedFrom?: number, from = linkedFrom && numbered[linkedFrom - 1]!.id) => {
    const index = numbered.length + 1;
    const linked = linkedFrom !== undefined;
    const source = store.links.describe(record.id);
    if (!source) return false;
    const hit = hits?.get(record.id);
    const { mark, sent, text } = write({ record, from: linkedFrom, hit, title: source.title, mayName: (id) => mayName(record.id, id) }, index, '', readable(record.id, linked), time.language);
    const line = text(mark);
    // The line that says which organizations are the person's grows with each of them.
    const said = record.collectionId === ORGANIZATIONS && lens ? lens.membership([...numbered, { id: record.id }]) : membership;
    const size = budget.size(line) + Number(lines.length > 0) + taken(said) - taken(membership);
    if (used + size + kept() > budget.most) return false;
    used += size;
    membership = said;
    // Store only a locator, never another copy of field text or headings in the conversation.
    const passage = hit && { start: hit.start, end: hit.end, updatedAt: record.updatedAt,
      collectionUpdatedAt: store.getCollection(record.collectionId).updatedAt };
    numbered.push({ ...source, linked, ...(passage ? { passage } : {}) });
    lines.push(line);
    detail.push(from ? { from } : {});
    whose.push({ record, mark, sent, now: mark });
    included.add(record.id);
    if (open) settle(index - 1);
    return true;
  };

  const includedBase: StoredRecord[] = [];
  for (const [at, record] of base.slice(0, ASK.records).entries()) {
    if (at === time.lead) leadDetails();
    if ((!collectionId || record.collectionId === collectionId) && add(record)) includedBase.push(record);
  }
  leadDetails();
  for (const [index, record] of includedBase.entries()) {
    if (!expandLinks) break;
    if (numbered.length >= ASK.records) break;
    for (const id of expandLinks === true ? store.links.neighbours([record.id], ASK.records) : expandLinks.get(record.id) ?? []) {
      if (baseIds.has(id) || included.has(id)) continue;
      const near = store.getRecord(id);
      if (lens?.out(near) || conversation?.holds(near)) continue;
      add(near, index + 1);
      if (numbered.length >= ASK.records) break;
    }
  }
  for (const [parent, ids] of conversation?.links ?? []) for (const id of ids) {
    if (baseIds.has(id) || included.has(id) || numbered.length >= ASK.records) continue;
    const near = store.getRecord(id);
    // The number of its parent has up to three digits.
    if (!lens?.out(near) && !conversation!.holds(near)) add(near, 999, parent);
  }
  // Every record has its place now. What is left goes to the facts of the later ones.
  for (const at of later) details(at);
  share();
  const missing: MissingFacts = { all: [], some: [] };
  for (const at of incomplete()) missing[known.get(at)!.shown ? 'some' : 'all'].push(at + 1);
  for (const [at, { shown, groups }] of known) if (shown < groups.length) detail[at]!.facts = shown;
  if (!numbered.length && !conversation) throw new LumenError(base.length && budget !== inCharacters ? 'local_context_exceeded' : 'nothing_to_ask');
  return { numbered, lines, membership, missing, undecided, sent: detail, left: budget.most - used };
}

/**
 * Fenced code, code in a line, links and addresses, which stay as written, or numbers in square brackets:
 * [2], [1, 2] or [1-3].
 */
const CITED = new RegExp([
  /(?:^|(?<=\n))[ \t>]*(?<fence>`{3,}|~{3,})[^\n`]*(?=\n|$)(?:[\s\S]*?\n[ \t>]*\k<fence>[`~]*[ \t]*(?=\n|$)|[\s\S]*$)/,
  /(?<!`)(?<ticks>`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<ticks>(?!`)/,
  / ?!?\[[^[\]\n]*\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"\n]*")?\)/,
  /https?:\/\/(?:[^\s<>[\]()]|\[[^[\]\s]*\](?=[\w=&/%#?]))+/,
  / ?\[(\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*)\]/,
].map((part) => part.source).join('|'), 'g');

/** The numbers of one marker that belong to a record. A range counts when both of its ends do, for the records it holds. */
function citedNumbers(marker: string, exists: (number: number) => boolean) {
  return [...new Set(marker.split(/[,;]/).flatMap((part) => {
    const ends = part.split(/[–-]/).map(Number);
    const [from, until] = [ends[0]!, ends.at(-1)!];
    return ends.length === 2 && exists(from) && exists(until) && from < until
      ? Array.from({ length: until - from + 1 }, (_, index) => from + index).filter(exists) : ends.filter(exists);
  }))];
}

/** Writes an answer with its own numbers, from 1 on. `numbered` can have gaps: a number whose record may not be read any more. */
export function citeAnswer(text: string, numbered: readonly (AskSource | undefined)[]) {
  const sources: AskSource[] = [];
  const answer = text.slice(0, ANSWER_CHARS).replace(CITED, (found, _fence, _code, marker?: string) => {
    if (marker === undefined) return found;
    const numbers = citedNumbers(marker, (number) => Boolean(numbered[number - 1]));
    // One number is meant as a citation. Several that name no record may be a list or a measured range.
    if (!numbers.length) return /^\d+$/.test(marker) ? '' : found;
    const own = [...new Set(numbers.map((number) => {
      const source = numbered[number - 1]!;
      const index = sources.indexOf(source);
      return index === -1 ? sources.push(source) : index + 1;
    }))];
    return `${found.startsWith(' ') ? ' ' : ''}${own.map((index) => `[${index}]`).join(' ')}`;
  });
  return { answer, citations: sources.map((source) => source.id), sources };
}

/** The same answer with the numbers its records have in the conversation. One without a number is left out. */
export const renumbered = (answer: string, numberOf: (index: number) => number | undefined) =>
  answer.replace(CITED, (found, _fence, _code, marker?: string) => {
    if (marker === undefined) return found;
    const number = /^\d+$/.test(marker) ? numberOf(Number(marker) - 1) : undefined;
    return number ? found.replace(marker, () => String(number)) : /^\d+$/.test(marker) ? '' : found;
  });
