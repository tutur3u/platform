import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import { LumenError } from '../errors';
import { CHATS_SINCE, FactReader } from '../facts/suggest';
import type { GenerationService } from '../generate/service';
import type { Logger } from '../logs/logger';
import { savedModel, watchModel } from '../models/saved';
import { ConnectionFinder, UNSENT } from '../review/finder';
import type { FinderModel } from '../review/types';
import { stoppedByKey } from '../secrets/store-errors';
import type { ReviewService } from '../review/service';
import type { Place } from '../review/types';
import { savedBrief } from './brief';
import { Timeline } from './events';
import { IdentityService } from './identity';
import { beginImports, type QuestionMaker } from './import-result';
import { Improvements, newRun, searchRun } from './improvements';
import { homeNumbers, nextSteps, overview, totals, understanding } from './overview';
import { Profiles } from './profile';
import { RECALL_SETTING, recall, recalls } from './recall';
import { Sources } from './sources';
import { Spending } from './spending';
import { AUTONOMY, type Identity, type MindSettings, type MindStatus, type Phase } from './types';
import { Understanding } from './understand';

const PASS_MS = 60_000;
const SOON_MS = 1_500;
const AI_GAP_MS = 20 * 60_000;
const AI_RETRY_MS = 60 * 60_000;
/** Changed records worth another model request. Fewer wait for company. */
const AI_BATCH = 4;
const LAST_ASK = 'mind.ai.last';

const named = ({ provider, model }: { provider: string; model: string }) => `${provider}/${model}`;

const dayOf = (time: number) => {
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/**
 * Keeps improving a workspace while Lumen is open: it reads what changed in connected
 * folders and, only when allowed, asks a model for the bigger picture and for records that
 * belong together, and links what the user lets it link. One pass runs at a time and every change is on the timeline.
 */
export class Autopilot {
  readonly timeline: Timeline;
  readonly sources: Sources;
  readonly profiles: Profiles;
  readonly understanding: Understanding;
  readonly finder: ConnectionFinder;
  readonly facts: FactReader;
  readonly identity: IdentityService;
  readonly improvements: Improvements;
  /** Finds questions the imported records can answer. Not every Lumen has it. */
  questions?: QuestionMaker;
  private readonly spending: Spending;
  private checking?: ReturnType<typeof setTimeout>;
  private timer?: ReturnType<typeof setTimeout>;
  private pass?: { stop: AbortController; done: Promise<void> };
  private allowed = new AbortController();
  private started = false;
  private closed = false;
  private seen = '';
  private aiAfter = 0;
  private aiError: string | null = null;
  /** Models Ollama passed on to another computer when they were last asked, so nothing was sent to them. */
  private readonly elsewhere = new Set<string>();
  private nextPassAt: number | null = null;
  private work: { phase: Phase; current: string | null; done: number; total: number } & { /** The model that reads, and since when. */ model?: string; since?: number } = { phase: 'idle', current: null, done: 0, total: 0 };
  private last: MindStatus['lastPass'] = null;

  constructor(
    home: string, private readonly store: Store, relationships: RelationshipStore, readonly review: ReviewService,
    private readonly generation: GenerationService, private readonly logger?: Logger, embeddings?: EmbeddingService, private readonly now: () => number = Date.now
  ) {
    this.timeline = new Timeline(store, now);
    this.improvements = new Improvements(store, relationships, this.timeline, review);
    this.spending = new Spending(store, () => dayOf(this.now()));
    this.sources = new Sources(store, home, this.timeline, now);
    this.profiles = new Profiles(store);
    this.understanding = new Understanding(store, generation, now);
    this.facts = new FactReader(store, generation, now);
    this.identity = new IdentityService(store, relationships, () => this.locale, now);
    this.finder = new ConnectionFinder({
      store, relationships, generation, now, locale: () => this.locale,
      meaning: embeddings && ((id, limit) => embeddings.near(id, limit)),
      saved: (startedAt) => this.settle(searchRun(startedAt)),
    });
  }

  settings(): MindSettings {
    const read = (key: string) => this.store.getSetting(key);
    return {
      running: read('mind.running') !== 'false',
      autonomy: AUTONOMY.find((item) => item === read('mind.autonomy')) ?? 'ask',
      recall: recalls(this.store),
      ai: read('mind.ai') === 'true',
      aiChats: Boolean(read(CHATS_SINCE)),
      aiDaily: Number(read('mind.aiDaily') ?? 10),
      aiDailyUsd: this.spending.limit(),
    };
  }

  configure(values: Partial<MindSettings> & { locale?: 'en' | 'vi' }) {
    const set = (key: string, value: unknown) => { if (value !== undefined) this.store.setSetting(key, String(value)); };
    const before = this.settings();
    set('mind.running', values.running);
    set('mind.autonomy', values.autonomy);
    set(RECALL_SETTING, values.recall);
    set('mind.ai', values.ai);
    // The time is kept, so nothing written before either yes is read.
    const chats = values.aiChats ?? (values.ai && !before.ai ? before.aiChats : undefined);
    if (chats !== undefined && !(chats && before.ai && before.aiChats)) this.store.setSetting(CHATS_SINCE, chats ? String(this.now()) : null);
    set('mind.aiDaily', values.aiDaily);
    if (values.aiDailyUsd !== undefined) this.spending.setLimit(values.aiDailyUsd);
    set('mind.locale', values.locale);
    if (values.running === false || values.ai === false || values.aiChats === false) this.pass?.stop.abort();
    if (values.running === false || values.ai === false) {
      this.allowed.abort();
      this.allowed = new AbortController();
    }
    if (values.ai || values.running || values.autonomy) {
      this.seen = '';
      this.aiAfter = 0;
      this.aiError = null;
      // Switching it on, or resuming, is the person's own wish for another try.
      if (values.ai || values.running) this.understanding.tried(false);
      this.soon();
    }
    return this.settings();
  }

  get busy() { return this.work.phase !== 'idle'; }
  get doing() { return this.work; }

  /** Whether enough is new for a model to look at, if one may. */
  waitsForModel() { return this.settings().ai && this.summaryDue(false); }

  /** Ends what a model does now. It is not begun again right away, and nothing it had finished is lost. */
  rest() {
    if (!this.work.model) return;
    this.pass?.stop.abort();
    this.aiAfter = this.now() + AI_GAP_MS;
  }

  /** For work a model does by itself outside a pass. It ends when background AI is turned off or paused, also when it is on again after it. */
  get whileAllowed() { return this.allowed.signal; }

  private get locale() { return this.store.getSetting('mind.locale') === 'vi' ? 'vi' as const : 'en' as const; }

  /** The person and their names, and whether their records are still being looked through. */
  me(): Identity { return { ...this.identity.get(), checking: this.checking !== undefined }; }

  /** Looks through all records once the answer to the request is out, even while background work is paused. */
  identify() {
    clearTimeout(this.checking);
    this.checking = setTimeout(() => {
      this.checking = undefined;
      if (this.closed) return;
      this.names();
      this.soon();
    }, 0);
  }

  private names() {
    try { this.identity.check(); } catch (error) {
      this.logger?.log('error', 'app', 'autopilot', 'Could not look for the names of the user', { code: error instanceof LumenError ? error.code : 'internal_error' });
    }
  }

  start() {
    this.started = true;
    beginImports(this.store, this.now());
    try { this.sources.tidy(); } catch (error) {
      this.logger?.log('warn', 'app', 'autopilot', 'Could not remove unfinished uploads', { code: (error as NodeJS.ErrnoException).code ?? 'internal_error' });
    }
    this.schedule(SOON_MS);
  }

  /** Something changed: look again shortly instead of at the next pass. */
  soon() { if (this.started && !this.pass) this.schedule(SOON_MS); }

  private schedule(ms: number) {
    if (this.closed || !this.started) return;
    clearTimeout(this.timer);
    this.nextPassAt = this.now() + ms;
    this.timer = setTimeout(() => void this.run(), ms);
    this.timer.unref?.();
  }

  /** Runs one pass, or joins the one already running. */
  run(force = false): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.pass) return this.pass.done;
    if (!force && !this.settings().running) {
      this.schedule(PASS_MS);
      return Promise.resolve();
    }
    clearTimeout(this.timer);
    this.nextPassAt = null;
    const stop = new AbortController();
    const done = this.step(stop.signal, force).catch((error) => {
      if (stop.signal.aborted || this.closed) return;
      const code = error instanceof LumenError ? error.code : 'internal_error';
      this.logger?.log('error', 'app', 'autopilot', 'A background pass failed', { code });
      this.timeline.add({ kind: 'error', detail: code });
    }).finally(() => {
      this.pass = undefined;
      this.work = { phase: 'idle', current: null, done: 0, total: 0 };
      this.schedule(PASS_MS);
    });
    this.pass = { stop, done };
    return done;
  }

  private version() {
    const row = this.store.db.query(`SELECT (SELECT coalesce(max(updated_at), 0) || ':' || count(*) FROM records) || '|' ||
      (SELECT coalesce(max(updated_at), 0) || ':' || count(*) FROM record_relationships) || '|' ||
      (SELECT coalesce(max(created_at), 0) || ':' || count(*) FROM mind_ideas WHERE state = 'open') AS value`).get() as { value: string };
    return `${row.value}|${this.settings().autonomy}`;
  }

  private async step(signal: AbortSignal, force: boolean) {
    const started = performance.now();
    const run = newRun();
    this.work = { phase: 'reading', current: null, done: 0, total: 0 };
    const { read, cut } = await this.sources.scan(signal, (current, done, total) => { this.work = { phase: 'reading', current, done, total }; });
    signal.throwIfAborted();
    await this.think(signal, force, run);
    signal.throwIfAborted();
    let linked = 0;
    if (force || this.version() !== this.seen) {
      this.work = { phase: 'connecting', current: null, done: 0, total: 0 };
      await Bun.sleep(0);
      // Only so many suggestions wait at once, so linking some makes room for the ones held back.
      for (let made = -1; made !== 0;) {
        this.names();
        made = this.connect(run);
        linked += made;
        if (!this.identity.get().result?.more) break;
        await Bun.sleep(0);
        signal.throwIfAborted();
      }
      this.seen = this.version();
    }
    this.remember();
    this.last = { at: this.now(), ms: Math.round(performance.now() - started), read, cut, linked };
  }

  /** Makes the links the user lets it make without asking. Each one is on the timeline and can be undone. */
  private connect(run: string) {
    const { autonomy } = this.settings();
    if (autonomy === 'ask') return 0;
    const items = this.review.report().items.filter((item) => item.kind === 'connect' && (autonomy === 'all' || item.confidence === 'clear') && !this.review.unsure(item));
    // A link nobody can find on the timeline could not be undone from it, so both are saved or neither is.
    return this.store.db.transaction(() => {
      const made = this.review.link(items, 'autopilot');
      for (const link of made) this.timeline.add({ kind: 'linked', sourceId: run, recordId: link.sourceId, otherId: link.targetId, relationshipId: link.id, detail: link.label });
      return made.length;
    })();
  }

  /** The same for a run the user started, whose suggestions are saved whether or not linking works. */
  private settle(run: string) {
    if (!this.settings().running) return;
    try { this.connect(run); } catch (error) {
      const code = error instanceof LumenError ? error.code : 'internal_error';
      this.logger?.log('error', 'app', 'autopilot', 'Could not link suggestions', { code });
      this.timeline.add({ kind: 'error', sourceId: run, detail: code });
    }
  }

  private usedToday() {
    const start = new Date(this.now());
    start.setHours(0, 0, 0, 0);
    return (this.store.db.query("SELECT count(*) AS n FROM mind_events WHERE kind IN ('understood', 'suggested', 'advised', 'compared') AND ts >= ?").get(start.getTime()) as { n: number }).n
      + Number(this.store.getSetting(`mind.failed.${dayOf(this.now())}`) ?? 0);
  }

  /** A request that failed after it was sent can still have cost money, so it counts. */
  failed() {
    const key = `mind.failed.${dayOf(this.now())}`;
    this.store.setSetting(key, String(Number(this.store.getSetting(key) ?? 0) + 1));
  }

  /** For `charged` of every request that counts for the day, also one that failed. */
  readonly spent = (_cost: number | null, about: number | null) => this.spending.add(about);

  /** Whether today's cost limit keeps the background from asking this model. One on this computer or in the local network goes on. */
  overCost({ place }: { place: Place }) { return place === 'cloud' && this.spending.reached(); }

  /** The model for questions. Without one nothing runs in the background, whatever was kept for connections. */
  private asked() { return savedModel(this.store, this.generation, 'ask'); }

  /** The models that may read records in the background: none once that is off or no model answers questions. A pause ends by itself, so they count then too. */
  readers(): FinderModel[] {
    const asked = this.settings().ai ? this.asked() : null;
    const links = asked && this.finder.background();
    return [asked, links].flatMap((model) => model ?? []);
  }

  /** Whether the big picture is to be written: enough has changed, there is none yet, or an older version wrote it. */
  private summaryDue(force: boolean) {
    const waiting = this.understanding.waiting();
    return (waiting > 0 && (force || waiting >= AI_BATCH || !savedBrief(this.store))) || this.understanding.again(force);
  }

  /** The background work a model could do now, the kind that did not run last first. */
  private due(force: boolean) {
    const due: ('brief' | 'links' | 'facts')[] = [];
    if (this.summaryDue(force)) due.push('brief');
    if (this.finder.backlog().length >= (force ? 1 : AI_BATCH)) due.push('links');
    // Few texts are about a fact, so one is enough.
    if (this.facts.waiting()) due.push('facts');
    const last = this.store.getSetting(LAST_ASK);
    const order = ['brief', 'links', 'facts'];
    const turn = (task: string) => (order.indexOf(task) - order.indexOf(last ?? 'facts') + 2) % 3;
    return due.sort((a, b) => turn(a) - turn(b));
  }

  private async think(signal: AbortSignal, force: boolean, run: string) {
    const { ai, aiDaily } = this.settings();
    if (!ai || !this.asked() || (!force && this.now() < this.aiAfter)) return;
    for (const task of this.due(force)) {
      // Every request counts, so all kinds of work share one daily limit.
      if (this.usedToday() >= aiDaily) return;
      // Read again for each: the first request takes long enough to choose None or another model.
      const target = task === 'links' ? this.finder.background() : this.asked();
      if (!target) return;
      if (this.overCost(target)) continue;
      // Asked again right before sending: another request may have reached the limit while this one waited.
      const watched = watchModel(this.store, this.generation, target, 'ask');
      const within = () => { if (this.overCost(target)) throw new LumenError('generation_busy', 409); };
      const still = () => { watched(); within(); };
      // Only a pass the person starts may make the system ask for the saved key.
      if (!force && this.generation.waitsForKey(target.provider)) continue;
      this.store.setSetting(LAST_ASK, task);
      const tried = !this.understanding.again(false);
      this.work = { phase: ({ brief: 'understanding', links: 'connecting', facts: 'comparing' } as const)[task], current: null, done: 0, total: 0, model: target.model, since: this.now() };
      try {
        if (task === 'brief') {
          this.understanding.tried(true);
          const brief = await this.understanding.run(target.provider, target.model, this.locale, signal, force, still, this.spent);
          if (brief) this.timeline.add({ kind: 'understood', sourceId: run, count: brief.records, detail: brief.model });
        } else if (task === 'facts') {
          const read = await this.facts.run(target.provider, target.model, signal, force, still, this.spent);
          if (read) this.timeline.add({ kind: 'compared', sourceId: run, count: read.texts, detail: read.model });
        } else {
          const read = await this.finder.once(signal, force, this.spent, within);
          if (read) this.timeline.add({ kind: 'suggested', sourceId: run, count: read.records, detail: read.model });
        }
        this.aiError = null;
        this.elsewhere.delete(named(target));
        this.aiAfter = this.now() + (this.due(false).length ? PASS_MS : AI_GAP_MS);
      } catch (error) {
        signal.throwIfAborted();
        const code = error instanceof LumenError ? error.code : 'generation_failed';
        // This one does not pass by itself, so the status says it.
        if (code === 'local_model_elsewhere') {
          this.aiError = code;
          this.elsewhere.add(named(target));
        }
        // Nothing was sent: the model was busy or changed, or the saved key was not there to use. The status says so.
        if (UNSENT.has(code) || stoppedByKey(code)) {
          // Only the summary's own try is taken back, and only when none had failed before it.
          if (task === 'brief') this.understanding.tried(tried);
          this.aiAfter = this.now() + PASS_MS;
          return;
        }
        this.failed();
        this.aiError = code;
        this.aiAfter = this.now() + AI_RETRY_MS;
        this.timeline.add({ kind: 'error', sourceId: run, detail: code });
        return;
      }
    }
  }

  /** One line per day, so growth can be shown over time. */
  private remember() {
    const count = totals(this.store);
    this.store.db.query('INSERT OR REPLACE INTO mind_days (day, records, links, score) VALUES (?, ?, ?, ?)')
      .run(dayOf(this.now()), count.records, count.links, understanding(this.store, this.profiles.complete(), count).value);
  }

  private view() {
    return { review: this.review.report(), sources: this.sources.list(), brief: this.understanding.brief(), now: this.now() };
  }
  overview() { return overview(this.store, this.view()); }
  steps() { return nextSteps(this.store, { ...this.view(), profiles: this.profiles, numbers: homeNumbers(this.store, this.now()) }); }

  status(): MindStatus {
    const settings = this.settings();
    const { model: _model, since: _since, ...work } = this.work;
    const usedToday = this.usedToday();
    const asked = this.asked();
    const provider = asked?.provider ?? null;
    const costReached = this.spending.reached();
    const { usd, unpriced } = this.spending.spent();
    return {
      ...work, phase: this.work.phase === 'idle' && !settings.running ? 'paused' : this.work.phase,
      lastPass: this.last, nextPassAt: settings.running ? this.nextPassAt : null, settings, erased: this.store.erased,
      // The same call as when a question about chosen records is sent, so the page cannot say anything else.
      profileGoesAlong: recall(this.store, { question: '', everything: false }).used?.profile === true,
      ai: { summaryAt: this.summaryDue(false) ? Math.max(this.nextPassAt ?? 0, this.aiAfter) : null, usedToday, limit: settings.aiDaily, lastError: this.aiError, elsewhere: asked !== null && this.elsewhere.has(named(asked)), provider,
        spent: usd, unpriced, costReached, models: { links: this.finder.background(), other: asked },
        state: !settings.ai ? 'off' : !provider ? 'needs_model' : usedToday >= settings.aiDaily || (costReached && asked?.place === 'cloud') ? 'waiting'
          : this.generation.waitsForKey(provider) ? 'needs_key' : 'ready' },
    };
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.checking);
    this.pass?.stop.abort();
    this.finder.close();
    this.sources.returning.close();
  }
}
