import type { Store, StoredRecord } from '../db/store';
import type { Evidence } from '../retrieval/context';
import { documentOf } from '../retrieval/document';
import { evidenceSize, passageOf } from '../retrieval/pick';
import type { EarlierTurn } from './conversation';

/** Records of the last answer whose names help to find what a short question is about. */
const NAMES = 5;
/** Records found through the conversation take turns with those the question finds by itself, up to this many. */
const FROM_CONVERSATION = 8;

/**
 * What a follow-up is about when its own words do not say so: the question before it and the records that answer was
 * written from. "Who works there?" finds the people of the place just discussed, in any language, without a list of words.
 */
export function followUp(question: string, said: readonly EarlierTurn[]) {
  const last = said.at(-1);
  if (!last) return undefined;
  const sources = last.sources.length ? last.sources : said.at(-2)?.sources ?? [];
  const names = sources.slice(0, NAMES).map(({ title }) => title.slice(0, 120)).filter((title) => title.trim());
  const about = [last.question.slice(0, 300), ...names].join('\n');
  return { about, search: `${question}\n${about}` };
}

/**
 * Joins what the question finds with what it finds together with the conversation. The best of each keeps its place, unless
 * `placed` puts what the question names before the rest.
 */
export function withConversation(own: Evidence, more: Evidence, placed: (records: readonly StoredRecord[]) => StoredRecord[] = (records) => [...records]): Evidence {
  const extra = more.selected.slice(0, FROM_CONVERSATION);
  const turns: StoredRecord[] = [];
  const rest = own.selected.slice(own.lead);
  for (let at = 0; at < Math.max(rest.length, extra.length); at += 1) turns.push(...[rest[at], extra[at]].filter((record) => record !== undefined));
  const selected = [...new Map([...own.selected.slice(0, own.lead), ...placed(turns)].map((record) => [record.id, record])).values()];
  const chosen = new Set(selected.map(({ id }) => id));
  const links = new Map<string, string[]>();
  const taken = new Set<string>();
  for (const [from, ids] of [...more.links, ...own.links]) {
    const fresh = ids.filter((id) => !chosen.has(id) && !taken.has(id));
    if (!chosen.has(from) || !fresh.length) continue;
    for (const id of fresh) taken.add(id);
    links.set(from, [...links.get(from) ?? [], ...fresh]);
  }
  return { selected, lead: own.lead, matched: new Set([...own.matched, ...more.matched]), links, hits: new Map([...more.hits, ...own.hits]) };
}

/** One of each in turn, then what is left. */
const inTurns = <T>(a: readonly T[], b: readonly T[]) => Array.from({ length: Math.max(a.length, b.length) }, (_, at) => [a[at], b[at]].filter((item) => item !== undefined)).flat();

/** What a question still has to be sent, next to what the conversation has. `used` takes turns with what the question finds. */
export function newEvidence(store: Store, { selected, lead, links, hits }: Evidence, renewed: readonly StoredRecord[], holds: (record: StoredRecord) => boolean, tokens?: number, used: readonly StoredRecord[] = []) {
  const { each } = evidenceSize(tokens);
  // One that changed and does not fit the question itself starts at its beginning.
  for (const record of [...renewed, ...used]) if (!hits.has(record.id) && JSON.stringify(record.data).length > each) {
    hits.set(record.id, passageOf(documentOf(record, store.getCollection(record.collectionId)), { start: 0, end: 0, path: [], score: 0 }, each));
  }
  const held = new Set(selected.filter(holds).map(({ id }) => id));
  const part = (inside: boolean) => new Map([...links].filter(([from]) => held.has(from) === inside));
  const first = renewed.filter(({ id }) => !held.has(id));
  const begun = new Set([...held, ...first.map(({ id }) => id)]);
  const fresh = selected.filter(({ id }) => !begun.has(id));
  const leading = selected.slice(0, lead).filter(({ id }) => !begun.has(id)).length;
  return {
    selected: [...new Map([...first, ...fresh.slice(0, leading), ...inTurns(fresh.slice(leading), used)].map((record) => [record.id, record])).values()],
    lead: lead || first.length ? first.length + leading : 0, hits,
    links: part(false),
    /** Links of records that were sent before. */
    before: part(true),
  };
}
