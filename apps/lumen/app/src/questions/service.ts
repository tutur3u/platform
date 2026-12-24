import { createHash } from 'node:crypto';
import type { ChatScope } from '../chat/types';
import type { Store } from '../db/store';
import { fold } from '../domain/words';
import { noneErased } from '../generate/chosen-model';
import type { Counted } from '../generate/counted';
import type { GenerationService } from '../generate/service';
import type { Locale } from '../generate/types';
import { localDay } from '../guidance/facts';
import { LumenError } from '../errors';
import { learningMode } from '../learning/mode';
import type { FinderModel } from '../review/types';
import { BEFORE, QUESTIONS, signOf } from './behind';
import { type Doc, dataOf } from './corpus';
import { findAll, findingKey, leftOf, sameSubject, type Subject, subjectOf } from './find';
import { countOnce, type Learned, liking, passedBy, shownOn } from './learned';
import { PLANS } from './plans';
import { TooLong } from './steps';
import type { DataQuestion, Finding, FindingKind, QuestionRole, TourStop } from './types';
import { plainQuestion } from './words';
import { QUESTIONS_FORMAT, questionRequest, readQuestions } from './write';

const FORM = 2;
/** The place of a question that stood under an answer and not in the list. */
const UNDER = -1;
/** Up to two about the next days, three that surprise and one about what to do next. An overview was offered by earlier builds only. */
const MIX: Record<QuestionRole, number> = { overview: 0, now: 2, surprise: 3, next: 1 };
const MOST = { shown: 5, from: 1_000, asked: 2_000, named: 3, seen: 3, behind: 20, removed: 200, next: 2, tour: 6, lines: 4 } as const;
/** Kinds that say what is still to do or to settle. */
const NEXT = new Set(['empty', 'unanswered', 'conflict', 'missing']);

interface Item extends DataQuestion { role: QuestionRole; /** The findings it was made from. */ keys: string[]; /** What they are about. */ about?: Subject[]; /** Records beside them that may hold the answer. They go along when it is asked. */ near?: string[]; /** Those it was also made from, beyond the most that go along. Always there when those are as many as can be, also when it is empty. */ rest?: string[] }
interface Kept { form: number; locale: Locale; /** When its records were read. */ at: number; /** Records whose own time lies after that, because a clock was wrong. */ later?: Later; items: Item[]; /** Those the person took away and where each stood, the newest first. */ removed?: { item: Item; place: number }[]; /** Offered earlier, the newest first. */ before?: (Pick<Item, 'text' | 'from' | 'near' | 'about'> & { sign?: string })[]; /** Offered under an answer, the newest first. */ after?: Item[]; /** The findings a model was asked about last, and how the records were then. It is not asked again for either. */ worded?: string; state?: string; /** The findings a request failed for. */ failed?: string; model?: string; learned?: Learned }
type Later = Record<string, number>;
/** A question that could be shown, and when its records were read. */
interface Offer { item: Item; at: number; later?: Later }
type Known = Pick<Doc, 'id' | 'title' | 'file'>;
interface Found { found: Finding[]; docs: Known[]; at: number; later: Later; state: string; erasures: string; locale: Locale }
/** What was found last in each project. It holds lines of records, so erasing one empties it at once. */
const lasts = new WeakMap<Store['db'], Found>();

/** What a request needs to be sent: made by whoever knows what the person allowed. */
export interface Permit {
  model: FinderModel;
  still: () => void;
  counted: Counted;
  asks?: boolean;
}

const wordsOf = (text: string) => new Set(fold(text).filter((word) => word.length > 1));
/** Whether two questions ask the same, in nearly the same words. */
export function alike(a: string, b: string) {
  const [one, two] = [wordsOf(a), wordsOf(b)];
  const both = [...one].filter((word) => two.has(word)).length;
  return both / Math.max(1, one.size + two.size - both) >= 0.6;
}

/** In a query, whether a record is as it was when it was read: `?1` is that time, `?2` those with a later one. */
const AS_READ = '(r.updated_at <= ?1 OR EXISTS (SELECT 1 FROM json_each(?2) l WHERE l.key = r.id AND l.value = r.updated_at))';

function readKept(store: Store): Kept | null {
  try {
    const kept = JSON.parse(store.getSetting(QUESTIONS) ?? 'null') as Kept | null;
    return kept?.form === FORM && Array.isArray(kept.items) ? kept : null;
  } catch { return null; }
}

/** One that was taken away, without its words and without the names of its records. What it is about is still known. */
const wordless = ({ role, keys, about, from }: Item): Item => ({ id: '', role, keys, about, from, text: '', names: [], files: false });

/**
 * Forgets every question once records are erased, because each may quote one. What was taken away stays away as far as
 * that can be told from the records that are left: their ids, the kind of the finding, and hashes of names that stand in them.
 */
export function forgetQuestions(store: Store) {
  const kept = readKept(store);
  lasts.delete(store.db);
  const removed = kept?.removed ?? [];
  const one = store.db.query('SELECT data FROM records WHERE id = ?');
  // One that can't be read counts as gone: a list of questions must never stop an erase.
  const text = (id: string) => { const data = dataOf((one.get(id) as { data: string } | null)?.data ?? ''); return data ? Object.values(data).join('\n') : undefined; };
  const stays = leftOf(removed.flatMap(({ item }) => item.about ?? []), text);
  const left = removed.flatMap(({ item, place }) => {
    const about = item.about?.flatMap((subject) => stays(subject) ?? []);
    // The key of a finding is made from all its names and values at once, and an overview is about everything.
    return about?.length || item.role === 'overview' ? [{ item: wordless({ ...item, from: [], about, keys: [] }), place }] : [];
  });
  store.setSetting(QUESTIONS, left.length ? JSON.stringify({ form: FORM, locale: kept!.locale, at: 0, items: [], removed: left } satisfies Kept) : null);
}

/**
 * Questions worth asking about what is in a project. Lumen counts and compares on this computer, a model may word the best of it,
 * and every question keeps the records it was made from, which go along when somebody asks it. What is kept is one short list.
 */
export class DataQuestions {
  private finding?: Promise<boolean>;
  /** The records, day and language of the last look. */
  private seen = '';
  /** The records of the last import. What stands out in them goes first. */
  private newest?: ReadonlySet<string>;
  /** While a model words them. */
  wording: { model: string; since: number } | null = null;

  constructor(private readonly store: Store, private readonly generation: Pick<GenerationService, 'workspaceText'>, private readonly now: () => number = Date.now) {}

  private get last() { return lasts.get(this.store.db); }

  private kept() { return readKept(this.store); }

  /** What was learned from the person, or nothing while learning is off. */
  private learned(kept = this.kept()): Learned | undefined { return learningMode(this.store) === 'off' ? undefined : kept?.learned ?? {}; }

  /** The counts after a question was taken away or brought back. */
  private awayAfter({ about = [] }: Item, by: 1 | -1) {
    const learned = this.learned();
    return learned && { ...learned, away: countOnce(learned.away, about.map(({ kind }) => kind), by) };
  }

  /** Those whose records are all there and as they were, and that nobody has asked since. */
  private live(): Item[] {
    const kept = this.kept();
    if (!kept?.items.length) return [];
    const ids = [...new Set(kept.items.flatMap(({ from }) => from))];
    const same = new Set((this.store.db.query('SELECT r.id FROM records r JOIN collections c ON c.id = r.collection_id AND c.deleted = 0 WHERE r.deleted = 0 AND ' + AS_READ + ' AND r.id IN (SELECT value FROM json_each(?3))')
      .all(kept.at, JSON.stringify(kept.later ?? {}), JSON.stringify(ids)) as { id: string }[]).map(({ id }) => id));
    const asked = new Set(this.asked().map((question) => fold(question).join(' ')));
    return kept.items.filter((item) => !dropped(item)).filter(({ from, text }) => from.every((id) => same.has(id)) && !asked.has(fold(text).join(' ')));
  }

  /** What to show for a chat. `collections` leaves out questions that need another dataset. */
  shown(locale: Locale, collections?: readonly string[]): DataQuestion[] {
    if (this.kept()?.locale !== locale) return [];
    const inside = collections && this.store.db.query('SELECT count(*) AS n FROM records WHERE id IN (SELECT value FROM json_each(?1)) AND collection_id IN (SELECT value FROM json_each(?2))');
    const list = this.live().filter((item) => !inside || (allKnown(item) && (inside.get(JSON.stringify(madeFrom(item)), JSON.stringify(collections)) as { n: number }).n === madeFrom(item).length));
    // Every place that shows them has at least the first few.
    const kept = this.kept()!;
    const learned = this.learned(kept);
    const passed = learned && shownOn(learned, list.slice(0, MOST.seen).flatMap(({ keys }) => keys), localDay(this.now()));
    if (passed) this.save({ ...kept, learned: { ...learned, passed } });
    return list.map(given);
  }

  /** What goes first: kinds the person asks about, then the rest, then kinds they take away, and last what they passed by for days. */
  private rank() {
    const learned = this.learned() ?? {};
    const likes = liking(learned);
    return (keys: readonly string[], [kind]: readonly FindingKind[]) => passedBy(learned, keys) ? -2 : kind ? likes(kind) : 0;
  }

  /** The questions made from at least one of these records, for the result of an import. Reads only what is there. */
  about(records: ReadonlySet<string>): DataQuestion[] {
    return this.live().filter(({ from }) => from.some((id) => records.has(id))).map(given);
  }

  /**
   * Questions that go on from an answer: made from the records it rests on, and about something nobody asked or took away yet.
   * They are found among what was counted already. Nothing is sent, and what is offered is kept, so its records go along when it is asked.
   */
  after(turnId: string, locale: Locale): DataQuestion[] {
    const turn = this.store.db.query('SELECT c.sources, t.scope FROM chat_turns c JOIN chat_threads t ON t.id = c.thread_id WHERE c.id = ? AND c.receipt_for IS NULL').get(turnId) as { sources: string; scope: string } | null;
    const kept = this.kept();
    if (!turn || kept?.locale !== locale) return [];
    const scope = JSON.parse(turn.scope) as ChatScope;
    const read = new Set((JSON.parse(turn.sources) as { id: string }[]).map(({ id }) => id));
    if (scope.kind === 'records' || !read.size) return [];
    const { offers, open } = this.unasked(kept, scope.kind === 'collections' ? scope.ids : undefined);
    const share = ({ from }: Item) => from.filter((id) => read.has(id)).length / from.length;
    const order = this.order();
    const picked: Item[] = [];
    for (const offer of offers.filter(({ item }) => share(item) > 0).sort((a, b) => share(b.item) - share(a.item) || order(b.item) - order(a.item))) {
      if (picked.length === MOST.next) break;
      if (open(offer, picked)) picked.push(offer.item);
    }
    this.offerToo(kept, picked);
    return picked.map(given);
  }

  /**
   * A walk through what stands out: one question for each kind of finding, with the lines it was seen in. It holds only what was
   * counted already and what nobody asked or took away. Nothing is sent, and what is offered is kept as under an answer.
   */
  tour(locale: Locale, collections?: readonly string[]): TourStop[] {
    const kept = this.kept();
    if (kept?.locale !== locale) return [];
    const { offers, open, last } = this.unasked(kept, collections);
    const order = this.order();
    const picked: Item[] = [];
    for (const offer of offers.sort((a, b) => order(b.item) - order(a.item))) {
      if (picked.length === MOST.tour) break;
      if (open(offer, picked)) picked.push(offer.item);
    }
    this.offerToo(kept, picked);
    const titles = new Map(last?.docs.map(({ id, title }) => [id, title.trim().slice(0, 80)]));
    const place = this.store.db.query('SELECT r.collection_id AS id FROM records r JOIN collections c ON c.id = r.collection_id AND c.deleted = 0 WHERE r.deleted = 0 AND ' + AS_READ + ' AND r.id = ?3');
    return picked.flatMap((item) => {
      const kind = item.about?.[0]?.kind;
      if (!kind) return [];
      const quotes = (last?.found ?? []).filter((finding) => item.keys.includes(findingKey(finding))).flatMap((finding) => finding.quotes);
      const lines = quotes.filter(({ text }, at) => text && quotes.findIndex((other) => other.text === text) === at).flatMap(({ record, text }) => {
        const collection = (place.get(last!.at, JSON.stringify(last!.later), record) as { id: string } | null)?.id;
        return collection && (!collections || collections.includes(collection)) ? [{ record, collection, title: titles.get(record) ?? '', text }] : [];
      });
      // One line of each record goes before a second one, because what several files show together is what nobody sees in one.
      const first = lines.filter(({ record }, at) => lines.findIndex((line) => line.record === record) === at);
      const shown = [...first, ...lines.filter((line) => !first.includes(line))].slice(0, MOST.lines);
      return [{ kind, question: given(item), lines: lines.filter((line) => shown.includes(line)) }];
    });
  }

  /** What could still be asked: the questions of the list and those about everything else that was found. `open` says whether one is news beside those picked before it. */
  private unasked(kept: Kept, collections?: readonly string[]) {
    const last = this.last?.locale === kept.locale && this.last.erasures === this.store.erasures ? this.last : undefined;
    const make = maker(last?.docs ?? []);
    const plain = plainOnes(last?.found ?? [], kept.locale).map(({ role, text, findings }) => make(role, text, [...new Set(findings.flatMap(({ records }) => records))], findings, findings.some(({ part }) => part), findings.flatMap(({ near }) => near)));
    const asked = this.asked();
    const said = new Set(asked.flatMap((question) => [fold(question).join(' '), signOf(question)]));
    const removed = (kept.removed ?? []).map(({ item }) => item);
    // What a question was about that somebody asked is no news, in whatever words.
    const known = [...removed, ...[...kept.items, ...kept.after ?? [], ...(kept.before ?? []).map((one) => ({ ...one, text: one.sign ?? one.text }))].filter(({ text }) => said.has(fold(text).join(' ')))].flatMap(({ about = [] }) => about);
    const away = new Set(removed.flatMap(({ keys }) => keys));
    const inside = this.store.db.query('SELECT count(*) AS n FROM records r JOIN collections c ON c.id = r.collection_id AND c.deleted = 0 WHERE r.deleted = 0 AND ' + AS_READ + ' AND r.id IN (SELECT value FROM json_each(?3)) AND (?4 IS NULL OR r.collection_id IN (SELECT value FROM json_each(?4)))');
    const readable = ({ item, at, later = {} }: Offer) => (!collections || allKnown(item)) && (inside.get(at, JSON.stringify(later), JSON.stringify(madeFrom(item)), collections ? JSON.stringify(collections) : null) as { n: number }).n === madeFrom(item).length;
    const offers: Offer[] = [...this.live().filter(({ role }) => role !== 'overview').map((item) => ({ item, at: kept.at, later: kept.later })), ...plain.map((item) => ({ item, at: last!.at, later: last!.later }))];
    const open = (offer: Offer, picked: readonly Item[]) => {
      const { text, about = [], keys } = offer.item;
      if (keys.some((key) => away.has(key)) || about.some((one) => known.some((other) => sameSubject(other, one)) || picked.some((other) => other.about?.some(({ kind }) => kind === one.kind)))) return false;
      return !asked.some((other) => alike(other, text)) && ![...removed, ...picked].some((other) => alike(other.text, text)) && readable(offer);
    };
    return { offers, open, last };
  }

  private order() {
    const rank = this.rank();
    return ({ keys, about = [] }: Item) => rank(keys, about.map(({ kind }) => kind));
  }

  /** Keeps what is offered beside the list, so that its records go along when it is asked. */
  private offerToo(kept: Kept, picked: readonly Item[]) {
    const fresh = picked.filter(({ id }) => ![...kept.items, ...kept.after ?? []].some((item) => item.id === id));
    if (fresh.length) this.save({ ...kept, after: [...fresh, ...kept.after ?? []].slice(0, BEFORE) });
  }

  /** Takes a question away. What it is about is not offered again, however it is worded. */
  remove(id: string) {
    const kept = this.kept();
    const item = kept?.items.find((one) => one.id === id);
    const under = item ? undefined : kept?.after?.find((one) => one.id === id);
    if (kept && under) this.save({ ...kept, learned: this.awayAfter(under, 1), after: kept.after!.filter((one) => one !== under), removed: [{ item: under, place: UNDER }, ...kept.removed ?? []].slice(0, MOST.removed) });
    if (!kept || !item) return;
    const items = kept.items.filter((one) => one !== item);
    this.save({ ...kept, learned: this.awayAfter(item, 1), items, removed: [{ item, place: kept.items.indexOf(item) }, ...kept.removed ?? []].slice(0, MOST.removed) });
    if (!this.live().some(({ role }) => role !== 'overview')) this.plainAgain();
  }

  /** Brings one back that was just taken away, to where it stood. Where a model's words are gone since, a plain question about it may stand there again. */
  putBack(id: string) {
    const kept = this.kept();
    const back = kept?.removed?.find(({ item }) => item.id === id);
    if (!kept || !back) return;
    kept.learned = this.awayAfter(back.item, -1);
    const removed = kept.removed!.filter((one) => one !== back);
    if (back.place === UNDER) { this.save({ ...kept, after: back.item.text ? [back.item, ...kept.after ?? []] : kept.after, removed }); return; }
    if (back.item.text) { this.save({ ...kept, items: inOrder(kept.items.filter((one) => one.id !== id).toSpliced(back.place, 0, back.item)), removed }); return; }
    this.save({ ...kept, removed });
    if (!kept.worded) this.plainAgain();
  }

  /** Takes back all that a model wrote. A model that may word them again later is asked once more. */
  unword() {
    const kept = this.kept();
    if (!kept) return;
    const words = kept.removed?.some(({ item }) => item.worded);
    if (!kept.worded && !kept.failed && !words) {
      if (kept.before?.some(({ text }) => text)) this.save(kept, true);
      return;
    }
    const { worded: _worded, state: _state, failed: _failed, model: _model, ...rest } = kept;
    // Undo still finds one that was taken away, but no longer its words.
    const removed = rest.removed?.map(({ item, place }) => ({ item: item.worded ? { ...wordless(item), id: item.id } : item, place }));
    this.save({ ...rest, items: rest.items.filter((item) => !item.worded), after: rest.after?.filter((item) => !item.worded), removed }, true);
    this.plainAgain();
  }

  /** The plain questions about what was found last. When that is not known any more, the next look brings them. */
  private plainAgain() {
    const [kept, last] = [this.kept(), this.last];
    if (!kept) return;
    if (!last || last.locale !== kept.locale || last.erasures !== this.store.erasures) { this.seen = ''; return; }
    this.save({ ...kept, at: last.at, later: last.later, items: this.choose(plainOnes(last.found, kept.locale)) });
  }

  private asked() {
    return (this.store.db.query('SELECT question FROM chat_turns ORDER BY created_at DESC LIMIT ?').all(MOST.asked) as { question: string }[]).map(({ question }) => question);
  }

  /**
   * Counts and compares again, and keeps the plain questions until a model has worded better ones. Sends nothing.
   * It does nothing while the records are as they were, and says whether it looked.
   */
  async refresh(locale: Locale, signal?: AbortSignal, newest?: ReadonlySet<string>): Promise<boolean> {
    if (newest) this.newest = newest;
    // One at a time: the second waits and then reads what the first may have missed.
    const before = this.finding;
    const own = (async () => { await before?.catch(() => {}); return await this.look(locale, signal); })();
    this.finding = own;
    try { return await own; } finally { if (this.finding === own) this.finding = undefined; }
  }

  /** What changes with every record that is added, changed or deleted. */
  private state() {
    const row = this.store.db.query("SELECT count(*) || ':' || coalesce(max(updated_at), 0) || ':' || coalesce(sum(deleted), 0) AS value FROM records").get() as { value: string };
    return row.value;
  }

  private async look(locale: Locale, signal?: AbortSignal) {
    const { erasures } = this.store;
    const [at, state] = [this.now(), this.state()];
    const seen = `${locale}:${localDay(at)}:${state}:${erasures}`;
    if (this.seen === seen) return false;
    let result: Awaited<ReturnType<typeof findAll>>;
    try { result = await findAll(this.store, localDay(at), { newest: this.newest, signal }); } catch (error) {
      // The same records would take as long again.
      if (error instanceof TooLong) this.seen = seen;
      throw error;
    }
    if (erasures !== this.store.erasures) return true;
    const { found, corpus } = result;
    this.seen = seen;
    const docs = [...corpus.docs.values()];
    const later = Object.fromEntries(docs.flatMap(({ id, at: own = 0 }) => own > at ? [[id, own]] : []));
    lasts.set(this.store.db, { found, docs: docs.map(({ id, title, file }) => ({ id, title, file })), at, later, state, erasures, locale });
    const before = this.kept();
    if (!this.worded(before, locale)) {
      this.save({ form: FORM, locale, at, later, items: this.choose(plainOnes(found, locale)), ...(before?.failed && { failed: before.failed }) });
      return true;
    }
    // What a model was asked about stays noted, whatever is left to show of it, so that it is not asked again for the same.
    const live = this.live();
    const worded = live.filter(({ role }) => role !== 'now');
    // What the next days hold is new each day, whatever was worded before.
    const now = this.choose(plainOnes(found.filter(({ kind }) => PLANS.has(kind)), locale));
    const items = worded.length ? inOrder([...now, ...this.renewed(worded, locale)]).slice(0, MOST.shown) : this.choose(plainOnes(found, locale));
    this.save({ ...before!, at, later, state, items });
    return true;
  }

  /** Those a model worded stay until something else stands out. What was passed by for days gives its place to a plain one before that, or goes behind the others. */
  private renewed(live: Item[], locale: Locale) {
    const learned = this.learned() ?? {};
    const stay = live.filter(({ keys }) => !passedBy(learned, keys));
    if (stay.length === live.length) return live;
    const others = this.choose(plainOnes(this.last!.found, locale)).filter((item) => item.role !== 'now' && !passedBy(learned, item.keys)
      && !stay.some((one) => one.keys.some((key) => item.keys.includes(key)) || alike(one.text, item.text))).slice(0, live.length - stay.length);
    const left = live.filter((item) => !stay.includes(item)).slice(0, live.length - stay.length - others.length);
    return inOrder([...stay, ...others, ...left]);
  }

  /** Whether a model was already asked about these findings, or about these records. */
  private worded(kept: Kept | null, locale: Locale) {
    return Boolean(kept?.worded) && kept!.locale === locale && (kept!.worded === this.key(locale) || kept!.state === this.last?.state);
  }

  private key(locale: Locale) {
    const found = this.last?.locale === locale ? forModel(this.last.found) : [];
    return found.length ? createHash('sha256').update(`${locale}:${found.map(findingKey).sort().join()}`).digest('hex').slice(0, 32) : '';
  }

  /** Whether there are findings no model was asked about yet. */
  waits(locale: Locale) {
    return Boolean(this.key(locale)) && this.last!.erasures === this.store.erasures && !this.worded(this.kept(), locale);
  }

  /** A request for these findings failed. After the second one the plain questions stay until something else stands out. */
  failed(locale: Locale) {
    const [kept, key] = [this.kept(), this.key(locale)];
    if (kept && key) this.store.setSetting(QUESTIONS, JSON.stringify({ ...kept, ...(kept.failed === key ? { worded: key, state: this.last!.state } : { failed: key }) }));
  }

  /** Asks a model once to word the findings. Returns how many records its questions rest on, or null when nothing was sent. */
  async word(permit: Permit, locale: Locale, signal: AbortSignal): Promise<number | null> {
    if (!this.waits(locale)) return null;
    const { found, docs, at, later, state, erasures } = this.last!;
    const key = this.key(locale);
    const sent = forModel(found);
    const request = questionRequest(docs, sent, locale);
    const kept = noneErased(this.store);
    // A record deleted or changed since it was read must not be sent.
    const read = this.store.db.query('SELECT count(*) AS n FROM records r WHERE r.deleted = 0 AND ' + AS_READ + ' AND r.id IN (SELECT value FROM json_each(?3))');
    const ids = JSON.stringify(docs.map(({ id }) => id));
    const own = JSON.stringify(later);
    const unchanged = () => { if ((read.get(at, own, ids) as { n: number }).n !== docs.length) throw new LumenError('generation_busy', 409); };
    this.wording = { model: permit.model.model, since: this.now() };
    try {
      const reply = await this.generation.workspaceText({
        provider: permit.model.provider, model: permit.model.model, operation: 'process', background: true, asks: permit.asks, ...permit.counted,
        still: () => { permit.still(); if (erasures !== this.store.erasures) throw new LumenError('record_erased', 409); unchanged(); },
        kept, step: { task: 'questions', records: sent.slice(0, request.sent).flatMap(({ records, quotes }) => [...records, ...quotes.map(({ record }) => record)]) }, format: QUESTIONS_FORMAT, effort: 'low', system: request.system, prompt: request.prompt,
      }, signal);
      signal.throwIfAborted();
      if (erasures !== this.store.erasures) return 0;
      const files = docs.filter(({ file }) => file).length;
      const written = readQuestions(reply.text, sent.slice(0, request.sent), locale, files || docs.length).map((item) => ({ ...item, worded: true }));
      // The plain ones fill the places for which the model wrote nothing usable.
      const items = this.choose([...written, ...plainOnes(found, locale)]);
      this.save({ form: FORM, locale, at, later, items, worded: key, state, model: reply.model });
      return new Set(items.flatMap(({ from }) => from)).size;
    } finally { this.wording = null; }
  }

  /** `hushed` keeps no words of what was offered earlier, only enough to know it again when it is asked. */
  private save(kept: Kept, hushed = false) {
    const old = this.kept();
    const after = kept.after ?? old?.after;
    // Whatever is no longer offered may still stand in a box, also when it was offered under an answer only.
    const before = [...[...old?.items ?? [], ...old?.after ?? []].filter(({ role, text }) => role !== 'overview' && ![...kept.items, ...after ?? []].some((item) => item.text === text)).map(({ text, from, near, about }) => ({ text, from, near, about })), ...old?.before ?? []].filter(onceEach()).slice(0, BEFORE).map((one) => hushed && one.text ? { ...one, text: '', sign: signOf(one.text) } : one);
    // What was taken away stays away, also in another language and after the records changed.
    this.store.setSetting(QUESTIONS, JSON.stringify({ ...kept, removed: kept.removed ?? old?.removed, after, before, learned: this.learned(kept.learned ? kept : old) }));
  }

  /** A mix of what can be answered: nothing twice, nothing that was asked before or taken away. */
  private choose(found: readonly Offered[]): Item[] {
    const rank = this.rank();
    const ranked = new Map(found.map((offer) => [offer, rank(offer.findings.map(findingKey), offer.findings.map(({ kind }) => kind))]));
    const offered = [...found].sort((a, b) => ranked.get(b)! - ranked.get(a)!);
    const { docs } = this.last!;
    const asked = this.asked();
    const removed = (this.kept()?.removed ?? []).map(({ item }) => item);
    const away = new Set(removed.flatMap(({ keys }) => keys));
    // The numbers and records of a finding change with every line that is added. What it is about stays.
    const gone = removed.flatMap(({ about = [] }) => about);
    const items: Item[] = [];
    const used = new Set<Finding>();
    const make = maker(docs);
    // One about the next days differs from that of last week by its day alone.
    const same = (role: QuestionRole, a: string, b: string) => role === 'now' ? fold(a).join(' ') === fold(b).join(' ') : alike(a, b);
    const free = (role: QuestionRole, text: string) => !asked.some((other) => same(role, other, text)) && !removed.some((other) => same(role, other.text, text)) && !items.some((item) => same(role, item.text, text));
    const kinds = new Map<string, number>();
    // First one of each kind, then a second one where places are left. Two about the same files say little more than one, and
    // what a model worded goes before the plain ones.
    const rounds = [true, false].flatMap((own) => [1, 2].flatMap((most) => offered.filter(({ worded = false }) => worded === own).map((offer) => ({ ...offer, most }))));
    const filed = (from: readonly string[]) => items.some((item) => { const both = from.filter((id) => item.from.includes(id)).length; return both * 2 > Math.min(from.length, item.from.length); });
    for (const { role, text, findings, worded, most } of rounds) {
      if (items.filter((item) => item.role === role).length >= MIX[role] || !free(role, text)) continue;
      const [kind] = findings.map((finding) => finding.kind);
      if (findings.some((finding) => away.has(findingKey(finding)) || gone.some((one) => sameSubject(one, subjectOf(finding))))) continue;
      if (findings.some((finding) => used.has(finding)) || (kinds.get(kind!) ?? 0) >= most) continue;
      const own = [...new Set(findings.flatMap(({ records }) => records))];
      const near = [...new Set(findings.flatMap((finding) => finding.near))].filter((id) => !own.includes(id));
      if ((!worded || most === 1) && filed(own)) continue;
      for (const finding of findings) used.add(finding);
      kinds.set(kind!, (kinds.get(kind!) ?? 0) + 1);
      // A model read the lines of both. A plain question was made from the finding alone.
      items.push(make(role, text, worded ? [...own, ...near] : own, findings, findings.some(({ part }) => part), worded ? [] : near, worded));
    }
    return inOrder(items).slice(0, MOST.shown);
  }
}

/** Lets each question through once, whether its words are still there or not. */
const onceEach = () => { const seen = new Set<string>(); return ({ text, sign = signOf(text) }: { text: string; sign?: string }) => !seen.has(sign) && Boolean(seen.add(sign)); };

/** Makes the entry of a question, with the names of the first records behind it. */
function maker(docs: readonly Known[]) {
  const titles = new Map(docs.map(({ id, title }) => [id, title.trim().slice(0, 80)]));
  const isFile = new Set(docs.filter(({ file }) => file).map(({ id }) => id));
  return (role: QuestionRole, text: string, all: string[], findings: readonly Finding[] = [], part = false, near: string[] = [], worded = false): Item => {
    const most = mostOf(role);
    const [from, rest] = [all.slice(0, most), all.slice(most)];
    return {
      id: createHash('sha256').update(`${role}\n${text}`).digest('hex').slice(0, 16), role, keys: findings.map(findingKey), about: findings.map(subjectOf), text, from, files: from.every((id) => isFile.has(id)),
      names: [...new Set(from.map((id) => titles.get(id)))].filter((title) => title !== undefined && title !== '').slice(0, MOST.named) as string[], ...(part && { part: true as const }), ...(worded && { worded: true as const }), ...(near.length && { near }), ...(from.length === most && { rest }),
    };
  };
}

const ORDER: QuestionRole[] = ['overview', 'now', 'surprise', 'next'];
const inOrder = (items: Item[]) => items.sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));

interface Offered { role: QuestionRole; text: string; findings: readonly Finding[]; worded?: boolean }
/** What a model may word. */
const forModel = (found: readonly Finding[]) => found.filter(({ kind }) => !PLANS.has(kind));
/** What is due goes first, then those about several files: a person sees what one file shows by opening it. */
const first = ({ kind, records }: Finding) => kind === 'due' ? 2 : Number(records.length > 1);
const plainOnes = (found: readonly Finding[], locale: Locale) => [...found].sort((a, b) => first(b) - first(a)).flatMap((finding): Offered[] => {
  const text = plainQuestion(finding, locale);
  return text ? [{ role: PLANS.has(finding.kind) ? 'now' : NEXT.has(finding.kind) ? 'next' : 'surprise', text, findings: [finding] }] : [];
});
/** All records a question says something about. In a chat about some datasets every one of them has to lie inside. */
const madeFrom = ({ from, rest = [] }: Item) => [...from, ...rest];
const mostOf = (role: QuestionRole) => role === 'overview' ? MOST.from : MOST.behind;
/** One from an earlier build may have been cut at the most without saying so. Then nobody knows what else it was made from. */
const allKnown = ({ role, from, rest }: Item) => rest !== undefined || from.length < mostOf(role);
/** How an earlier build began a question about certain weekdays: with a sentence that states something. */
const STATED = /:\s.*\.\s/su;
/** What an earlier build offered and this one does not: an overview, a name in several files without a model that read them, and a statement with a question behind it. */
const dropped = ({ role, about, worded, text }: Item) => role === 'overview' || (!worded && Boolean(about?.some(({ kind }) => kind === 'shared' || (kind === 'rhythm' && STATED.test(text)))));
const given = ({ role: _role, near: _near, rest: _rest, keys: _keys, about: _about, ...question }: Item): DataQuestion => question;
