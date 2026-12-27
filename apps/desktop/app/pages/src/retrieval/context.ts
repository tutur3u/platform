import type { Collection, StoredRecord, Store } from '../db/store';
import { plainWords } from '../find/match';
import { documentOf } from './document';
import { type EvidenceSize, evidenceSize, mix, passageOf, WIDE_TOKENS } from './pick';
import { prepare } from './rank';
import type { Hit, Method } from './types';

/** Records that are few and short enough go in together, so that totals and lists are complete. */
const ALL_CHARS = 12_000;
/** With fewer records found than this, a question may be a broad one, and others are added. */
const FEW = 8;
/** Linked records that share no word with the question, for a question that only the link answers. */
const LINKED_ONLY = 2;
/** How many links of one record are looked at, and how many at most to find those that may be read. */
const NEAR = 50;
const EVERY = 100_000;
/** Records that fit the question best and stay ahead of those that only changed in the time it asks about. */
const BEST = 3;
/** What a record takes besides its text, such as its number, its dataset and its title. */
const BESIDE = 150;

export interface EvidenceOptions {
  /** The context length of the model, when it is known. */
  tokens?: number;
  /** Also take records one link away: all of them, or those this lets through. */
  links?: boolean | ((id: string) => boolean);
  /** Short records go in as they are, and others are added when few were found. */
  whole?: boolean;
  /** The person chose exactly these records, so every one takes part. */
  closed?: boolean;
  /** Records the question is about, by id. They count as found when they are among those given. */
  about?: ReadonlySet<string>;
  /** Records that go in before most of the ones found, such as those changed in the time asked about. */
  first?: readonly StoredRecord[];
  /** The order of the records found, from the best match on. Without it the match alone decides. */
  order?: (found: StoredRecord[]) => StoredRecord[];
  /** What to add when the question finds nothing or little, best first. */
  others?: readonly StoredRecord[];
}

export interface Evidence {
  /** The records to send, best first. */
  selected: StoredRecord[];
  /** How many of them stand ahead of `first`: those the question names, then its best matches. */
  lead: number;
  /** Those the question itself matches or names. The others only fill the room. */
  matched: Set<string>;
  /** Which part of a record is sent, for those that are not sent as they are. Its place is the place a citation opens. */
  hits: Map<string, Hit>;
  /** The records to take from the links of each selected one. */
  links: Map<string, string[]>;
}

export interface FoundEvidence extends Evidence {
  /**
   * The same records with more around them, for a model with room to spare: longer passages of the matches, then weaker
   * matches, up to about `chars` in all. It only estimates what a request takes, so the caller checks that nothing got lost.
   */
  widen: (chars: number) => Evidence;
}

/** The records whose title stands in the question, one for each title: of several with the same one, the first given. */
export function namedBy<T>(question: string, records: readonly T[], titleOf: (record: T) => string): T[] {
  let text = plainWords(question);
  const titles = new Map<string, T>();
  for (const record of records) {
    const title = plainWords(titleOf(record));
    if (title.trim() && !titles.has(title) && text.includes(title)) titles.set(title, record);
  }
  // A short title inside a longer one is not named by it.
  return [...titles].sort(([a], [b]) => b.length - a.length).flatMap(([title, record]) => {
    if (!text.includes(title)) return [];
    text = text.replaceAll(title, ' | ');
    return [record];
  });
}

const unique = (records: readonly StoredRecord[]) => [...new Map(records.map(record => [record.id, record])).values()];
const lengthOf = (record: StoredRecord) => JSON.stringify(record.data).length;

/** Chooses what a model reads for a question: passages by words and by meaning, from different kinds of records, then what they link to. */
export function evidenceFor(store: Store, records: StoredRecord[], question: string, method: Exclude<Method, 'classic'>, vectors: string[], options: EvidenceOptions = {}): FoundEvidence {
  const { whole = false, closed = false, first = [], others = [], order = (matches: StoredRecord[]) => matches } = options;
  const size = evidenceSize(options.tokens);
  const available = new Map(records.map(record => [record.id, record]));
  const collections = new Map<string, Collection>();
  const collectionOf = ({ collectionId }: StoredRecord) => {
    let collection = collections.get(collectionId);
    if (!collection) collections.set(collectionId, collection = store.getCollection(collectionId));
    return collection;
  };
  const document = (record: StoredRecord) => documentOf(record, collectionOf(record));
  // The ranker apportions its character budget across the pool, including the last record.
  const search = prepare(records.map(document));
  const places = closed ? records.length : size.records;
  const ranked = search(question, method, closed ? places : places * 3, vectors).filter(hit => available.has(hit.id));
  const found = closed ? ranked : mix(ranked, places, hit => available.get(hit.id)!.collectionId);

  const every = closed || (whole && records.length > 0 && fits(records, ALL_CHARS));
  const added = every ? records : found.length === 0 ? whole || !first.length ? others : [] : whole ? others.slice(0, FEW) : [];
  const about = [...options.about ?? []].flatMap(id => available.get(id) ?? []);
  const matches = unique([...found.map(hit => available.get(hit.id)!), ...about]);
  // With little room only the first few are read, so what changed lately never goes ahead of what the question is about.
  const named = first.length ? unique([...about, ...namedBy(question, [...first, ...matches, ...records], record => String(record.data[collectionOf(record).fields[0]?.key ?? ''] ?? ''))]) : [];
  const lead = unique(first.length ? [...named, ...matches.slice(0, BEST)] : []);
  const selected = unique([...lead, ...first, ...order(matches), ...added])
    .slice(0, every || !found.length ? undefined : named.length + first.length + Math.max(matches.length, FEW));

  // A few chosen records share all of the room, so a long one is not cut while there is space.
  const each = closed ? Math.max(size.each, Math.floor(size.chars / Math.max(1, selected.length))) : size.each;
  const byId = new Map(found.map(hit => [hit.id, hit]));
  const hits = new Map<string, Hit>();
  for (const record of selected) {
    const hit = byId.get(record.id);
    if ((whole || !hit) && lengthOf(record) <= each) continue;
    hits.set(record.id, passageOf(document(record), hit ?? { start: 0, end: 0, path: [], score: 0 }, each, closed ? each : undefined));
  }
  const links = options.links ? linked(store, selected, document, question, vectors, size, hits, options.links === true ? undefined : options.links) : new Map<string, string[]>();
  const evidence = { selected, lead: lead.length, matched: new Set([...matches, ...named, ...(closed ? records : [])].map(({ id }) => id)), hits, links };
  const wide = evidenceSize(WIDE_TOKENS);
  let ranking: Hit[] | undefined;
  /** What matches the question less. Read once, however often it is widened. */
  const weaker = () => ranking ??= search(question, method, wide.records * 3, vectors, true).filter(hit => available.has(hit.id));
  const widen = (chars: number): Evidence => {
    const [more, passages] = [[...selected], new Map(hits)];
    const sent = new Set([...selected.map(({ id }) => id), ...[...links.values()].flat()]);
    let free = chars;
    for (const id of sent) free -= (hits.get(id)?.excerpt.length ?? lengthOf(available.get(id) ?? store.getRecord(id))) + BESIDE;
    for (const hit of found) {
      const now = passages.get(hit.id);
      if (!now) continue;
      const longer = passageOf(document(available.get(hit.id)!), hit, wide.each);
      const grown = longer.excerpt.length - now.excerpt.length;
      if (grown <= 0 || grown > free) continue;
      passages.set(hit.id, longer);
      free -= grown;
    }
    // They come after everything else. A small model would lose the right record among them, so it never gets them.
    // Those that only changed lately, or fill the room, take no place from a match.
    const left = wide.records - found.length;
    const rest = left > 0 && free > size.each ? weaker().filter(({ id }) => !sent.has(id)) : [];
    for (const hit of mix(rest, left, item => available.get(item.id)!.collectionId)) {
      const record = available.get(hit.id)!;
      const passage = passageOf(document(record), hit, size.each);
      if (passage.excerpt.length + BESIDE > free) continue;
      passages.set(record.id, passage);
      more.push(record);
      free -= passage.excerpt.length + BESIDE;
    }
    return { ...evidence, selected: more, hits: passages };
  };
  // Records the person chose share all of the room already.
  return { ...evidence, widen: closed ? () => evidence : widen };
}

function fits(records: readonly StoredRecord[], most: number) {
  let used = 0;
  return records.every(record => (used += lengthOf(record)) <= most);
}

/** The records one link away that say most about the question, each under the best record that leads to it. */
function linked(store: Store, selected: readonly StoredRecord[], document: (record: StoredRecord) => ReturnType<typeof documentOf>,
  question: string, vectors: string[], size: EvidenceSize, hits: Map<string, Hit>, allowed?: (id: string) => boolean) {
  const known = new Set(selected.map(record => record.id));
  const from = new Map<string, string>();
  for (const { id } of selected.slice(0, size.records)) {
    // Many that may not be read must not keep out the few that may.
    for (const other of allowed ? store.links.neighbours([id], EVERY).filter(allowed).slice(0, NEAR) : store.links.neighbours([id], NEAR)) if (!known.has(other) && !from.has(other)) from.set(other, id);
  }
  const records = new Map([...from.keys()].map(id => [id, store.getRecord(id)]));
  const documents = [...records.values()].map(document);
  const ranked = prepare(documents)(question, 'hybrid', size.linked, vectors.filter(id => from.has(id)));
  const matched = new Map(ranked.map(hit => [hit.id, hit]));
  const rest = [...from.keys()].filter(id => !matched.has(id)).slice(0, LINKED_ONLY);
  const links = new Map<string, string[]>();
  for (const id of [...matched.keys(), ...rest].slice(0, size.linked)) {
    const record = records.get(id)!;
    if (lengthOf(record) > size.each) hits.set(id, passageOf(document(record), matched.get(id) ?? { start: 0, end: 0, path: [], score: 0 }, size.each));
    links.set(from.get(id)!, [...links.get(from.get(id)!) ?? [], id]);
  }
  return links;
}
