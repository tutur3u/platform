import { askFacts } from '../facts/ask';
import { changesForAsk } from '../facts/changes';
import type { Period } from '../facts/when';
import type { Hit } from '../retrieval/types';
import type { LinkedRecord } from '../db/links';
import type { Store, StoredRecord } from '../db/store';
import { type Field, relationIds } from '../domain/fields';
import { LumenError } from '../errors';
import { recordDates } from './ask-now';
import { offerOrder } from './ask-order';
import { ANSWER_CHARS, ASK_CHARS } from './types';

export const ASK = { question: 2_000, records: 200, /** Records a text search reads; the ranker's own limit. */ searched: 1_000, chars: ASK_CHARS } as const;

/** How much of the records may be sent, in whatever `size` counts. */
export interface AskBudget { most: number; size: (line: string) => number }
const inCharacters: AskBudget = { most: ASK.chars, size: (line) => line.length };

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

export function askContext(store: Store, base: StoredRecord[], collectionId?: string, expandLinks: boolean | ReadonlyMap<string, readonly string[]> = true, hits?: ReadonlyMap<string, Hit>, budget = inCharacters,
  time: { periods: Period[]; changed: ReadonlySet<string>; /** How many of `base` get their place before any facts or changes do. */ lead?: number } = { periods: [], changed: new Set() }) {
  const numbered: AskSource[] = [];
  const lines: string[] = [];
  const baseIds = new Set(base.map((record) => record.id));
  const included = new Set<string>();
  const names = new Map<string, string>();
  const datesOf = recordDates(store);
  const linkFields = new Map<string, Field[]>();
  let used = 0;
  // Facts and changes never take the place of their record, and take at most half of the room.
  let extra = 0;
  let open = !time.lead;

  /** Puts the changes and facts of a record behind it: as many as fit, and how many are missing. */
  const details = (at: number) => {
    const { id } = numbered[at]!;
    const append = (name: string, items: readonly object[], total: number) => {
      for (let n = items.length; total > 0 && n >= 0; n -= 1) {
        const missing = total > n ? ` (${total - n} more ${name} not shown)` : '';
        const next = `${lines[at]}${n ? ` ${name} ${JSON.stringify(items.slice(0, n))}` : ''}${missing}`;
        const grown = budget.size(next) - budget.size(lines[at]!);
        if (used + grown > budget.most || extra + grown > budget.most / 2) continue;
        extra += grown;
        used += grown;
        lines[at] = next;
        return;
      }
    };
    if (time.changed.has(id)) {
      const { changes, total } = changesForAsk(store, id, time.periods);
      append('changes', changes, total);
    }
    const { facts, total } = askFacts(store.db, id, time.periods);
    append('facts', facts, total);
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

  /**
   * What a record's linked fields hold, as names in place of ids. A deleted record is left out, and so is the whole
   * field when it leads to a record this question may not read: one that was not chosen while links are not followed,
   * or one more link away.
   */
  const linkedNames = (record: StoredRecord, linked: boolean) => {
    let fields = linkFields.get(record.collectionId);
    if (!fields) linkFields.set(record.collectionId, fields = store.getCollection(record.collectionId).fields.filter((field) => field.type === 'relation'));
    const found: Record<string, string | undefined> = {};
    for (const { key } of fields) {
      const others = relationIds(record.data[key]).flatMap((id) => store.links.describe(id) ?? []);
      const readable = others.every(({ id }) => baseIds.has(id) || (!linked && Boolean(expandLinks)));
      found[key] = readable && others.map(({ title }) => title.slice(0, 200)).filter(Boolean).join(', ') || undefined;
    }
    return found;
  };

  const add = (record: StoredRecord, linkedFrom?: number) => {
    const index = numbered.length + 1;
    const linked = linkedFrom !== undefined;
    if ((linked || !collectionId) && !names.has(record.collectionId)) {
      names.set(record.collectionId, store.getCollection(record.collectionId).name);
    }
    const label = linked ? ` (linked from [${linkedFrom}], collection ${JSON.stringify(names.get(record.collectionId))})`
      : collectionId ? '' : ` (collection ${JSON.stringify(names.get(record.collectionId))})`;
    const origin = datesOf(record, Boolean(hits?.has(record.id))) + (record.synthetic ? ' (synthetic sample, exclude from factual analysis)' : '');
    const source = store.links.describe(record.id);
    if (!source) return false;
    const hit = hits?.get(record.id);
    const evidence = { ...(hit ? { title: source.title.slice(0, 200), section: hit.path, excerpt: hit.excerpt } : record.data), ...linkedNames(record, linked) };
    const line = `[${index}]${label}${origin} ${JSON.stringify(evidence)}`;
    const size = budget.size(line) + Number(lines.length > 0);
    if (used + size > budget.most) return false;
    used += size;
    // Store only a locator, never another copy of field text or headings in the conversation.
    const passage = hit && { start: hit.start, end: hit.end, updatedAt: record.updatedAt,
      collectionUpdatedAt: store.getCollection(record.collectionId).updatedAt };
    numbered.push({ ...source, linked, ...(passage ? { passage } : {}) });
    lines.push(line);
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
      add(store.getRecord(id), index + 1);
      if (numbered.length >= ASK.records) break;
    }
  }
  // Every record has its place now. What is left goes to the facts of the later ones.
  for (const at of later) details(at);
  if (!numbered.length) throw new LumenError(base.length && budget !== inCharacters ? 'local_context_exceeded' : 'nothing_to_ask');
  // Add relationship labels only when both records are already part of the selected evidence.
  const positions = new Map(numbered.map((record, index) => [record.id, index + 1]));
  const marks = numbered.map(() => '?').join(',');
  const edges = store.db.query(`
    SELECT source_id, target_id, label FROM record_relationships
    WHERE status = 'active' AND source_id IN (${marks}) AND target_id IN (${marks})
    ORDER BY created_at DESC, id LIMIT 200`).all(...positions.keys(), ...positions.keys()) as
    { source_id: string; target_id: string; label: string }[];
  for (const edge of edges) {
    const line = `[${positions.get(edge.source_id)}] -> [${positions.get(edge.target_id)}] ${JSON.stringify(edge.label)}`;
    const size = budget.size(line) + 1;
    if (used + size > budget.most) break;
    lines.push(line);
    used += size;
  }
  return { numbered, lines };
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

/** The numbers of one marker that belong to a record. A range counts when both of its ends do. */
function citedNumbers(marker: string, most: number) {
  const exists = (n: number) => n >= 1 && n <= most;
  return [...new Set(marker.split(/[,;]/).flatMap((part) => {
    const ends = part.split(/[–-]/).map(Number);
    const [from, until] = [ends[0]!, ends.at(-1)!];
    return ends.length === 2 && exists(from) && exists(until) && from < until
      ? Array.from({ length: until - from + 1 }, (_, index) => from + index) : ends.filter(exists);
  }))];
}

export function citeAnswer(text: string, numbered: readonly AskSource[]) {
  const sources: AskSource[] = [];
  const answer = text.slice(0, ANSWER_CHARS).replace(CITED, (found, _fence, _code, marker?: string) => {
    if (marker === undefined) return found;
    const numbers = citedNumbers(marker, numbered.length);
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
