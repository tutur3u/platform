import { preparingReader } from '../data/picture-run';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import { isOfflineOn, LumenError, NOT_HERE } from '../errors';
import { CHATS_SINCE, FactReader } from '../facts/suggest';
import type { DailyLimit } from '../generate/opening';
import type { GenerationService } from '../generate/service';
import type { Logger } from '../logs/logger';
import { savedModel, watchModel, withAddress } from '../models/saved';
import { DataQuestions } from '../questions/service';
import { ConnectionFinder, UNSENT } from '../review/finder';
import type { FinderModel } from '../review/types';
import { stoppedByKey } from '../secrets/store-errors';
import type { ReviewService } from '../review/service';
import type { Place } from '../review/types';
import { AfterImport, type Task } from './after-import';
import { AllowedLinks } from './allowed-links';
import { Consent, nameOf } from './consent';
import { DesktopWork, type WorkTurn } from './desktop-work';
import { Timeline } from './events';
import { IdentityService } from './identity';
import { beginImports, type QuestionMaker } from './import-result';
import { Improvements, newRun, searchRun } from './improvements';
import { homeNumbers, nextSteps, overview, totals, understanding } from './overview';
import { Profiles } from './profile';
import { sameTerms, termsOf } from './readers';
import { RECALL_SETTING, recall, recalls } from './recall';
import { Sources } from './sources';
import { SharedSpending } from '../shared/spending';
import { Spending } from './spending';
import type { RequestCount } from './request-count';
import { AUTONOMY, type Identity, type MindSettings, type MindStatus, type Phase, type SeenTerms } from './types';
import { AI_BATCH, AI_GAP_MS, Understanding } from './understand';

export type { RequestCount };

const PASS_MS = 60_000;
const SOON_MS = 1_500;
/** Pictures are read for this long, then new texts, questions and links have their turn. */
const PICTURES_MS = 45_000;
/** How long an answer waits for the one file the person let in. */
const ANSWER_MS = 2_000;
const AI_RETRY_MS = 60 * 60_000;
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
  /** Finds what stands out in the records and makes questions of it. */
  readonly asking: DataQuestions;
  /** What an import needs of it. It only looks on this computer. */
  questions: QuestionMaker;
  readonly after: AfterImport;
  /** The next request of what follows an import comes right away. */
  private hurry = false;
  /** Sources whose files a person asked for. They are read also while Autopilot is paused. */
  private wanted = new Set<string>();
  private readonly links: AllowedLinks;
  private readonly consent: Consent;
  /** In the desktop app nothing runs without the person's yes there and the app's word that it may run now. */
  private readonly desktop?: DesktopWork;
  private readonly unfollow?: () => void;
  private readonly spending: Spending;
  /** For all projects together, kept with the first one. */ private readonly everywhere: SharedSpending;
  /** The last request that limit had no room for. The model waits until there is as much, so it is not tried over and over. */
  private short: { model: string; most: number | null } | null = null;
  private checking?: ReturnType<typeof setTimeout>;
  private timer?: ReturnType<typeof setTimeout>;
  /** `only`: while Autopilot is paused, the sources it reads. `dropped`: a pause ended it, so nothing of it follows. */
  private pass?: { stop: AbortController; done: Promise<void>; only?: ReadonlySet<string>; dropped?: boolean };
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
    private readonly generation: GenerationService, private readonly logger?: Logger, embeddings?: EmbeddingService, private readonly now: () => number = Date.now,
    private readonly paused = false, turn?: WorkTurn
  ) {
    this.desktop = turn && new DesktopWork(store, turn);
    this.timeline = new Timeline(store, now);
    this.improvements = new Improvements(store, relationships, this.timeline, review);
    this.links = new AllowedLinks(store, review, this.timeline, () => this.settings(), logger);
    this.spending = new Spending(store, () => dayOf(this.now()));
    this.everywhere = new SharedSpending(store.shared?.everywhere ?? store.db, () => dayOf(this.now()));
    this.sources = new Sources(store, home, this.timeline, now);
    this.after = new AfterImport(store, this.sources);
    this.profiles = new Profiles(store);
    this.understanding = new Understanding(store, generation, now);
    this.facts = new FactReader(store, generation, now);
    this.asking = new DataQuestions(store, generation, now);
    this.questions = { about: (records) => this.asking.about(records), make: async (records, signal) => { await this.asking.refresh(this.locale, signal, records); } };
    this.consent = new Consent(store, () => this.readers(), () => this.asked());
    this.identity = new IdentityService(store, relationships, () => this.locale, now);
    const share = store.shared;
    if (share) share.changed = (group) => { if (!this.paused && !this.closed && this.desktop?.ai !== false && (group === 'background' || group === 'models')) this.defaultChanged(); };
    this.finder = new ConnectionFinder({
      store, relationships, generation, now, locale: () => this.locale,
      meaning: embeddings && ((id, limit) => embeddings.near(id, limit)),
      saved: (startedAt) => this.links.settle(searchRun(startedAt)),
    });
    // When its turn ends, a pass ends at once and nothing of it follows. A new turn begins with the next one.
    this.unfollow = this.desktop?.follow(() => { if (this.desktop?.open) return this.soon(); this.drop(); this.halt(); });
    if (this.paused || this.desktop) return;
    this.consent.begin();
    if (!this.settings().ai) { this.consent.off(); this.noQuestions(); }
  }

  settings(): MindSettings {
    const read = (key: string) => this.store.getSetting(key);
    return {
      running: this.desktop ? this.desktop.running : read('mind.running') !== 'false',
      autonomy: AUTONOMY.find((item) => item === read('mind.autonomy')) ?? 'ask',
      recall: recalls(this.store),
      ai: read('mind.ai') === 'true' && (this.desktop?.ai ?? true),
      aiChats: Boolean(read(CHATS_SINCE)),
      aiQuestions: this.consent.questions,
      aiDaily: Number(read('mind.aiDaily') ?? 10),
      aiDailyUsd: this.spending.limit(),
      everywhereUsd: this.everywhere.limit(),
      everywhereUnpriced: this.everywhere.requests(),
    };
  }

  /**
   * With `here`, the choices count in this project alone. `seen` comes with a yes: nothing starts when any of it is not
   * true any more.
   */
  configure({ here, seen, ...given }: Partial<MindSettings> & { locale?: 'en' | 'vi'; here?: boolean; seen?: SeenTerms }) {
    if (seen && !sameTerms(seen, termsOf(this.models(), this.settings()))) throw new LumenError('mind_terms_changed', 409);
    if (here) this.store.shared?.keepOwn('background');
    const set = (key: string, value: unknown) => { if (value !== undefined) this.store.setSetting(key, String(value)); };
    const before = this.settings();
    const values = this.desktop?.chosen(given) ?? given;
    set('mind.running', values.running);
    set('mind.autonomy', values.autonomy);
    set(RECALL_SETTING, values.recall);
    set('mind.ai', values.ai);
    // The time is kept, so nothing written before either yes is read.
    const chats = values.aiChats ?? (values.ai && !before.ai ? before.aiChats : undefined);
    if (chats !== undefined && !(chats && before.ai && before.aiChats)) this.store.setSetting(CHATS_SINCE, chats ? String(this.now()) : null);
    set('mind.aiDaily', values.aiDaily);
    if (values.aiDailyUsd !== undefined) this.spending.setLimit(values.aiDailyUsd);
    if (values.everywhereUsd !== undefined) this.everywhere.setLimit(values.everywhereUsd);
    if (values.everywhereUnpriced !== undefined) this.everywhere.setRequests(values.everywhereUnpriced);
    set('mind.locale', values.locale);
    // Turning it on is a yes to the models in use now, and turning it off takes every yes back: then none reads.
    if (values.ai !== undefined) this.consent.agree();
    // A new yes to background work for another provider or place does not bring along an old one to questions.
    if (values.aiQuestions === false || values.ai === false || (values.ai && !this.consent.questions)) this.noQuestions();
    if (values.aiQuestions && values.ai !== false) this.consent.agreeToQuestions();
    // A pause comes after every yes before it, so what was asked for waits as well.
    if (values.running === false) this.drop();
    if (values.running === false || values.aiChats === false || values.aiQuestions === false) this.pass?.stop.abort();
    if (values.running === false || values.ai === false) this.halt();
    if (values.ai || values.running || values.autonomy || values.aiQuestions) {
      this.seen = ''; this.aiAfter = 0; this.aiError = null;
      // Switching it on, or resuming, is the person's own wish for another try.
      if (values.ai || values.running) {
        this.understanding.tried(false); this.understanding.noWait();
      }
      this.soon();
    }
    return this.settings();
  }

  /** Without the yes, what a model wrote goes too. */
  private noQuestions() { this.consent.noQuestions(); this.asking.unword(); }

  private drop() { this.wanted.clear(); if (this.pass) this.pass.dropped = true; }

  private halt() {
    this.pass?.stop.abort();
    this.allowed.abort(); this.allowed = new AbortController();
  }

  /** The default was changed in another project. */
  private defaultChanged() {
    if (!this.settings().ai) {
      this.consent.off(); this.noQuestions();
      return this.halt();
    }
    this.aiAfter = 0; this.soon();
  }

  /** Whether the person agreed to this provider and place, and this project's page named it. */
  mayRead(model: Pick<FinderModel, 'provider' | 'place'>) { return this.consent.mayRead(model); }

  /** The page showed the line with these models, or, with `yes`, the person pressed Allow there. */
  tell(models: Omit<FinderModel, 'label'>[], yes = false) {
    this.consent.tell(models, yes);
    this.aiAfter = 0; this.soon();
  }

  private get waits() { return this.paused || (this.desktop !== undefined && !this.desktop.goes); }
  get busy() { return this.work.phase !== 'idle'; }
  get doing() { return this.work; }

  /** Whether enough is new for a model to look at, if one may. */
  waitsForModel() { return this.settings().ai && (this.after.next !== null || this.summaryDue(false)); }

  /** Whether models wait a while before the next request. */
  get rests() { return this.now() < this.aiAfter; }

  /** For work a model does by itself outside a pass. It ends when background AI is turned off or paused, also when it is on again after it. */
  get whileAllowed() { return this.allowed.signal; }

  private get locale() { return this.store.getSetting('mind.locale') === 'vi' ? 'vi' as const : 'en' as const; }

  /** The person and their names, and whether their records are still being looked through. */
  me(): Identity { return { ...this.identity.get(), checking: this.checking !== undefined }; }

  /** Looks through all records once the answer to the request is out, even while background work is paused. */
  identify() {
    if (this.waits) return;
    clearTimeout(this.checking);
    this.checking = setTimeout(() => {
      this.checking = undefined; if (this.closed) return;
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
    if (this.paused) return;
    this.started = true;
    beginImports(this.store, this.now());
    try { if (!this.desktop) this.sources.tidy(); } catch (error) {
      this.logger?.log('warn', 'app', 'autopilot', 'Could not remove unfinished uploads', { code: (error as NodeJS.ErrnoException).code ?? 'internal_error' });
    }
    this.schedule(SOON_MS);
  }

  /** Something changed: look again shortly instead of at the next pass. `asked`: a source whose files a person asked for: also when a pass is under way, right after it. */
  soon(asked?: string) { if (this.waits) return; if (asked) this.wanted.add(asked); if (this.pass) this.hurry ||= Boolean(asked ?? this.pass.only); else if (this.started) this.schedule(SOON_MS); }

  private schedule(ms: number) {
    if (this.closed || !this.started) return;
    clearTimeout(this.timer);
    this.nextPassAt = this.now() + ms;
    this.timer = setTimeout(() => void this.run(), ms);
    this.timer.unref?.();
  }

  /** Runs one pass, or joins the one already running. While Autopilot is paused, only the files a person asked for are read. */
  run(force = false): Promise<void> {
    if (this.paused) throw new LumenError('background_paused', 409);
    if (this.closed) return Promise.resolve();
    if (this.waits) { this.schedule(PASS_MS); return Promise.resolve(); }
    const now = this.pass;
    // A look at only some sources does not stand for a whole one, which then follows.
    if (now) return force && now.only ? now.done.then(() => now.dropped ? undefined : this.run(true)) : now.done;
    const asked = this.wanted;
    const only = force || this.settings().running ? undefined : asked;
    if (only && !only.size) { this.schedule(PASS_MS); return Promise.resolve(); }
    this.wanted = new Set();
    clearTimeout(this.timer);
    this.nextPassAt = null;
    const stop = new AbortController();
    const pass: NonNullable<typeof this.pass> = { stop, only, done: Promise.resolve() };
    pass.done = this.step(stop.signal, force, only).catch((error) => {
      // Ended by another setting: what was asked for is still to be read.
      if (stop.signal.aborted && !pass.dropped && asked.size) { for (const id of asked) this.wanted.add(id); this.hurry = true; }
      if (stop.signal.aborted || this.closed) return;
      const code = error instanceof LumenError ? error.code : 'internal_error';
      this.logger?.log('error', 'app', 'autopilot', 'A background pass failed', { code });
      this.timeline.add({ kind: 'error', detail: code });
    }).finally(() => {
      this.pass = undefined;
      this.work = { phase: 'idle', current: null, done: 0, total: 0 };
      this.schedule(this.hurry ? SOON_MS : PASS_MS);
      this.hurry = false;
    });
    return (this.pass = pass).done;
  }

  /** Lets Lumen read one file in spite of its name, or takes that back. It is read now, and no other file is because of it. */
  async allow(id: string, path: string, allowed: boolean, again = false) {
    const file = `${id} ${path}`;
    const own = {};
    if (!again) this.answers.set(file, own);
    const mark = allowed && !again ? await this.sources.letIn.markAt(id, path) : null;
    // Of two answers about one file the later one counts, also when it was quicker.
    if (this.closed || (!again && this.answers.get(file) !== own)) return { changed: 0 };
    if (!again) this.answers.delete(file);
    const answer = again ? this.sources.letIn.again(id, path) : this.sources.letIn.allow(id, path, mark);
    // A long file or a pass that is under way does not keep the page waiting.
    if (allowed) await Promise.race([this.readOne(id, path), Bun.sleep(ANSWER_MS)]);
    return answer;
  }

  /** Reads one technical file, because the person asked for it. No other file is read because of it. */
  async readAnyway(id: string, path: string) {
    const done = await Promise.race([this.readOne(id, path, true).then(() => true), Bun.sleep(ANSWER_MS).then(() => false)]);
    if (done && !this.closed && this.sources.unneeded(id).has(path)) throw new LumenError('data_empty_text', 409);
    return { ok: true };
  }

  private readonly answers = new Map<string, object>();

  /** In the place of a pass, so nothing else reads the same file. Passes go on as they were planned, or right after it when a person asked for one. */
  private async readOne(id: string, path: string, anyway = false) {
    while (this.pass) await this.pass.done;
    if (this.closed) return;
    const next = this.nextPassAt;
    clearTimeout(this.timer);
    const stop = new AbortController();
    this.work = { phase: 'reading', current: null, done: 0, total: 1 };
    const work = this.sources[anyway ? 'readAnyway' : 'readOne'](id, path, stop.signal);
    const done = work.catch(() => {}).finally(() => {
      this.pass = undefined;
      this.work = { phase: 'idle', current: null, done: 0, total: 0 };
      this.schedule(this.hurry ? SOON_MS : Math.max(0, (next ?? this.now() + PASS_MS) - this.now())); this.hurry = false;
    });
    this.pass = { stop, done };
    await work.catch((error) => { if (!stop.signal.aborted) throw error; });
  }

  /** With `only`, the files of these sources are read and nothing else is done: no other source, no model and no links. */
  private async step(signal: AbortSignal, force: boolean, only?: ReadonlySet<string>) {
    const started = performance.now();
    const run = newRun();
    this.work = { phase: 'reading', current: null, done: 0, total: 0 };
    this.after.before();
    const { read, cut, more } = await this.sources.scan(signal, (current, done, total) => { this.work = { phase: 'reading', current, done, total }; }, PICTURES_MS, only);
    signal.throwIfAborted();
    // An import is worth asking now. A model that failed a while ago keeps its rest.
    if (this.after.after() && !this.aiError) this.aiAfter = 0;
    // The person waits for these, and they need no model.
    await this.lookForQuestions(signal);
    this.look();
    if (!only) await this.think(signal, force, run);
    signal.throwIfAborted();
    let linked = 0;
    if (!only && (force || this.links.version() !== this.seen)) {
      this.work = { phase: 'connecting', current: null, done: 0, total: 0 };
      await Bun.sleep(0);
      // Only so many suggestions wait at once, so linking some makes room for the ones held back.
      for (let made = -1; made !== 0;) {
        this.names();
        made = this.links.connect(run);
        linked += made;
        if (!this.identity.get().result?.more) break;
        await Bun.sleep(0);
        signal.throwIfAborted();
      }
      this.seen = this.links.version();
    }
    if (!only) await this.follow(signal);
    this.remember();
    // Pictures that are left in what a person asked for are still to be read, also while Autopilot is paused.
    if (more) { this.hurry = true; for (const id of only ?? []) this.wanted.add(id); }
    this.last = { at: this.now(), ms: Math.round(performance.now() - started), read, cut, linked };
  }

  private usedToday() {
    const start = new Date(this.now());
    start.setHours(0, 0, 0, 0);
    return (this.store.db.query("SELECT count(*) AS n FROM mind_events WHERE kind IN ('understood', 'suggested', 'advised', 'compared') AND ts >= ?").get(start.getTime()) as { n: number }).n
      + Number(this.store.getSetting(`mind.failed.${dayOf(this.now())}`) ?? 0);
  }

  /** Requests of a day that no event tells of: sent and not answered yet, cut off, or failed. Below zero when an event of this day tells of one that left the day before. */
  private unanswered(by: number, day = dayOf(this.now())) {
    const key = `mind.failed.${day}`;
    const n = Number(this.store.getSetting(key) ?? 0) + by;
    this.store.setSetting(key, n ? String(n) : null);
  }

  /**
   * Counts one request for the day right before it leaves, so that one which is cut off, or never ends because Lumen was
   * closed, counts as well. Only `cost` ones count for the cost limit. A reply is told by an event, which counts from then on.
   */
  counting(model: Omit<FinderModel, 'label'>, { cost = true, sending, back }: { cost?: boolean; /** With each request that leaves. */ sending?: () => void; /** One that had left counts for nothing after all. */ back?: () => void } = {}): RequestCount {
    let day: string | null = null;
    let held = false;
    let offline = false;
    const sent = () => {
      offline = false;
      if (day !== null) return;
      day = dayOf(this.now());
      this.unanswered(1, day);
      sending?.();
    };
    const forget = () => {
      if (day === null) return;
      this.unanswered(-1, day);
      day = null;
      back?.();
    };
    return {
      counted: {
        hold: (most) => {
          held = true;
          // The limit of all projects comes first: when it has no room, nothing here was counted and nothing leaves.
          const all = cost && model.place === 'cloud' ? this.holdAll(model, most) : undefined;
          const own = this.store.db.transaction(() => { sent(); return cost ? this.spending.hold(most) : undefined; })();
          return (usd) => { own?.(usd); all?.(usd); };
        },
        charged: (_cost, about) => {
          if (held) return;
          sent();
          if (cost) this.spent(null, about);
        },
        unsent: () => {
          forget();
          offline = true;
        },
      },
      get sent() { return day !== null; },
      failed: () => { if (!offline) sent(); },
      unsent: () => { if (model.place === 'device') forget(); },
      told: () => {
        if (day !== null) this.unanswered(-1);
        day = null;
      },
    };
  }

  /** Today's cost limits, of this project and of all, for what a chat asks a cloud model by itself. It counts for both, and is no request of the background. */
  readonly daily: DailyLimit = {
    allows: (most) => this.spending.allows(most) && this.everywhere.allows(most),
    hold: (most) => {
      // As in `counting`: without room for all projects nothing is counted here.
      const all = this.everywhere.hold(most), own = this.spending.hold(most);
      return (usd) => { own(usd); all(usd); };
    },
  };

  /** Counts a cost for today's limit that is already known. */
  readonly spent = (_cost: number | null, about: number | null) => this.spending.add(about);

  /** Whether the requests of today are used up, by the limit as it is now: it can change while one runs. */
  spentAll() { return this.usedToday() >= this.settings().aiDaily; }

  /** What the limit of all projects must have room for before this model is asked again. Null for a model without a known price. */
  private needed(model: Omit<FinderModel, 'label'>) {
    if (this.short?.model === nameOf(model)) return this.short.most;
    return this.generation.usage?.ordinary(model.provider, model.model, { inputTokens: 1, outputTokens: 1 }) == null ? null : 0;
  }
  /** Counts it for all projects, or throws when that limit has no room, and remembers how much was missing. */
  private holdAll(model: Omit<FinderModel, 'label'>, most: number | null) {
    try { return this.everywhere.hold(most); } catch (error) {
      this.short = { model: nameOf(model), most };
      throw error;
    }
  }
  private overAll(model: Omit<FinderModel, 'label'>) { return model.place === 'cloud' && !this.everywhere.allows(this.needed(model)); }

  /** Whether a cost limit for today, of this project or of all, keeps the background from asking this model. One on this computer or in the local network goes on. */
  overCost(model: Omit<FinderModel, 'label'>) { return model.place === 'cloud' && (this.overAll(model) || this.spending.full()); }

  /** The model for questions. Without one nothing runs in the background, whatever was kept for connections. */
  private asked() { return savedModel(this.store, this.generation, 'ask'); }

  private models() { return { links: withAddress(this.store, this.finder.background()), other: withAddress(this.store, this.asked()) }; }

  /** The models that may read records in the background: none once that is off or no model answers questions. A pause ends by itself, so they count then too. */
  readers(): FinderModel[] {
    const { links, other } = this.settings().ai ? this.models() : { links: null, other: null };
    return [other, other && links].flatMap((model) => model ?? []);
  }

  /** Whether a model may word questions: that needs the yes to background work and the one to questions. */
  mayWord(model: Pick<FinderModel, 'provider' | 'place'>) { return this.settings().ai && this.consent.mayWord(model); }

  /** Whether there are findings that the chosen model may word and has not. */
  private wordable() {
    const model = this.asked();
    return model !== null && this.mayWord(model) && this.asking.waits(this.locale);
  }

  /** Whether the big picture is to be written. */
  private summaryDue(force: boolean) { return this.understanding.due(force); }
  /** Whether it need not wait for the rest of the other work: it was taken away, and no request failed. */
  private get missing() { return this.aiError === null && this.understanding.missing; }

  /** The background work a model could do now, the kind that did not run last first. */
  private due(force: boolean) {
    const due: Task[] = [];
    if (this.summaryDue(force) && (force || this.now() >= this.understanding.nextAt())) due.push('brief');
    if (this.finder.backlog().length >= (force ? 1 : AI_BATCH)) due.push('links');
    // Few texts are about a fact, so one is enough.
    if (this.facts.waiting()) due.push('facts');
    if (this.wordable()) due.push('questions');
    return this.inTurn(due);
  }

  private inTurn(due: Task[]) {
    const last = this.store.getSetting(LAST_ASK);
    const order = ['brief', 'links', 'facts', 'questions'];
    const turn = (task: string) => (order.indexOf(task) - order.indexOf(last ?? 'questions') + 3) % 4;
    return due.sort((a, b) => turn(a) - turn(b));
  }

  /** What a model has still to do for the records of the last import, also when it is less than would be worth a request otherwise. */
  private look() {
    const { after } = this;
    const records = after.records();
    after.tasks = [];
    after.progress = null;
    if (!records?.size || !after.left || !this.settings().ai || !this.asked()) return records;
    const waiting = this.finder.backlog().filter(({ id }) => records.has(id)).length;
    after.progress = { done: records.size - waiting, total: records.size };
    after.tasks = this.inTurn([...(this.understanding.waiting() && !this.understanding.quiet ? ['brief' as const] : []), ...(waiting ? ['links' as const] : []), ...(this.facts.waiting() ? ['facts' as const] : []), ...(this.wordable() ? ['questions' as const] : [])]);
    return records;
  }

  /** At the end of a pass: the next request, or, when a model has done all it can or may not do anything, the questions these records can answer. */
  private async follow(signal: AbortSignal) {
    const records = this.look();
    if (!records) return;
    const { after } = this;
    if (after.next) return;
    if (!after.asked && records.size) {
      try { await this.questions.make(records, signal); } catch (error) {
        signal.throwIfAborted();
        this.logger?.log('warn', 'app', 'autopilot', 'Could not find questions about an import', { code: error instanceof LumenError ? error.code : 'internal_error' });
      }
    }
    after.questioned();
    // Without a yes it waits: the person may still give one from the card.
    if (this.settings().ai && this.asked()) after.end();
  }

  private async think(signal: AbortSignal, force: boolean, run: string) {
    const rests = !force && this.now() < this.aiAfter;
    if (!this.settings().ai || !this.asked() || (rests && !this.missing)) return;
    const { after } = this;
    const first = after.records() ?? undefined;
    // While models rest, only a picture that was taken away is written, at its usual pace.
    const following = !rests && after.tasks.length > 0;
    const tasks = rests ? this.due(false).filter((task) => task === 'brief') : this.inTurn([...new Set([...after.tasks, ...this.due(force)])]);
    for (const task of tasks) {
      signal.throwIfAborted();
      // Everything that goes out in such a pass is one of the few that may follow at once, also what was due anyway.
      if (following && !after.left) return;
      // Every request counts, so all kinds of work share one daily limit.
      if (this.spentAll()) return;
      // Read again for each: the first request takes long enough to choose None or another model.
      const target = task === 'links' ? this.finder.background() : this.asked();
      if (!target) return;
      const mayGo = () => this.settings().ai && this.mayRead(target) && (task !== 'questions' || this.mayWord(target));
      if (!mayGo() || this.overCost(target)) continue;
      // Asked again right before sending: another request may have reached the limit while this one waited.
      const watched = watchModel(this.store, this.generation, target, 'ask');
      const request = this.counting(target, { sending: () => { if (following) after.used(); }, back: () => { if (following) after.back(); } });
      const within = () => { if (!mayGo() || (!request.sent && (this.spentAll() || this.overCost(target)))) throw new LumenError('generation_busy', 409); };
      /** What the timeline tells is counted there. Both are saved or neither is. */
      const answered = (event: Parameters<Timeline['add']>[0], also?: (id: number) => void) => this.store.db.transaction(() => { const id = this.timeline.add(event); also?.(id); request.told(); })();
      const still = () => { watched(); within(); };
      // Only a pass the person starts may make the system ask for the saved key.
      if (!force && this.generation.waitsForKey(target.provider)) continue;
      // Also when the person starts it: the status says why, and it does not end by itself.
      if (this.generation.closed(target.provider)) continue;
      this.store.setSetting(LAST_ASK, task);
      this.consent.reads(target);
      const tried = !this.understanding.again(false);
      this.work = { phase: ({ brief: 'understanding', links: 'connecting', facts: 'comparing', questions: 'asking' } as const)[task], current: null, ...(task === 'brief' ? this.understanding.progress() : { done: 0, total: 0 }), model: target.model, since: this.now() };
      try {
        if (task === 'brief') {
          this.understanding.tried(true);
          const brief = await this.understanding.run(target.provider, target.model, this.locale, signal, force, still, request);
          if (brief) answered({ kind: 'understood', sourceId: run, count: brief.records, detail: brief.model }, (event) => this.understanding.told(event));
        } else if (task === 'facts') {
          const read = await this.facts.run(target.provider, target.model, signal, force, still, request.counted);
          if (read) answered({ kind: 'compared', sourceId: run, count: read.texts, detail: read.model });
        } else if (task === 'questions') {
          const records = await this.asking.word({ model: target, still, counted: request.counted, asks: force }, this.locale, signal);
          if (records !== null) answered({ kind: 'advised', sourceId: run, ...(records && { count: records }), detail: target.model });
        } else {
          const read = await this.finder.once(signal, force, request.counted, within, first);
          if (read) answered({ kind: 'suggested', sourceId: run, count: read.records, detail: read.model });
        }
        this.aiError = null;
        this.elsewhere.delete(named(target));
        this.look();
        this.hurry ||= after.next !== null;
        this.aiAfter = this.now() + (after.next !== null ? 0 : this.due(false).length ? PASS_MS : AI_GAP_MS);
      } catch (error) {
        // Closing keeps the count: nothing can be written any more.
        if (signal.aborted && !this.closed) request.unsent();
        signal.throwIfAborted();
        const code = error instanceof LumenError ? error.code : 'generation_failed';
        // These do not pass by themselves, so the status says it.
        if (NOT_HERE.has(code) || code === 'local_model_left_out' || isOfflineOn(error)) this.aiError = code;
        if (code === 'local_model_elsewhere') this.elsewhere.add(named(target));
        // Nothing was sent: the model was busy or changed, or the saved key was not there to use. The status says so.
        if (UNSENT.has(code) || stoppedByKey(code)) {
          // Only the summary's own try is taken back, and only when none had failed before it.
          if (task === 'brief') {
            this.understanding.tried(tried); this.understanding.notSent();
          }
          request.unsent();
          this.aiAfter = this.now() + PASS_MS;
          return;
        }
        request.failed();
        if (task === 'questions') this.asking.failed(this.locale);
        if (task === 'brief' && !request.sent) {
          this.understanding.tried(tried); this.understanding.notSent();
        }
        this.aiError = code;
        this.aiAfter = this.now() + AI_RETRY_MS;
        this.timeline.add({ kind: 'error', sourceId: run, detail: code });
        return;
      }
    }
  }

  /** Looks on this computer for what stands out, when a record changed. Without questions everything else goes on, so what fails here is only noted. */
  private async lookForQuestions(signal: AbortSignal) {
    try { await this.asking.refresh(this.locale, signal, this.after.records() ?? undefined); } catch (error) {
      signal.throwIfAborted();
      this.logger?.log('error', 'app', 'questions', 'Could not look for questions', { code: error instanceof LumenError ? error.code : error instanceof Error ? error.name : 'internal_error' });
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
    const links = this.finder.background();
    const over = [asked, links].flatMap((model) => model && this.overAll(model) ? [this.needed(model)] : []);
    const costReached = this.spending.reached() || over.length > 0;
    const { usd, unpriced } = this.spending.spent();
    const all = this.everywhere.spent();
    const first = this.consent.first();
    return {
      ...work, phase: this.work.phase === 'idle' && !settings.running ? 'paused' : this.work.phase, ...(preparingReader() && { preparing: true }),
      lastPass: this.last, nextPassAt: settings.running ? this.nextPassAt : null, settings, erased: this.store.erased, run: this.store.run,
      // The same call as when a question about chosen records is sent, so the page cannot say anything else.
      profileGoesAlong: recall(this.store, { question: '', everything: false }).used?.profile === true,
      ai: { summaryAt: this.summaryDue(false) && !(asked && !this.mayRead(asked)) ? Math.max(this.nextPassAt ?? 0, this.missing ? 0 : this.aiAfter, this.after.tasks.includes('brief') ? 0 : this.understanding.nextAt()) : null, usedToday, limit: settings.aiDaily, lastError: this.aiError, closed: [asked, links].some((model) => model && this.generation.closed(model.provider)), elsewhere: asked !== null && this.elsewhere.has(named(asked)), provider,
        spent: usd, unpriced, costReached, first, needsYes: first.some((model) => this.consent.needsYes(model)), models: this.models(),
        priced: asked !== null && (this.generation.usage?.ordinary(asked.provider, asked.model, { inputTokens: 1, outputTokens: 1 }) ?? null) !== null,
        everywhere: { ...all, reached: over.length > 0, needs: Math.max(0, ...over.map((most) => most ?? 0)),
          byNumber: over.length > 0 && over.every((most) => most === null) && all.usd < (settings.everywhereUsd ?? 0) },
        state: !settings.ai ? 'off' : !asked || !provider ? 'needs_model' : !this.mayRead(asked) ? (this.consent.needsYes(asked) ? 'ask' : 'first') : usedToday >= settings.aiDaily || (costReached && asked.place === 'cloud') ? 'waiting'
          : this.generation.closed(provider) ? 'web' : this.generation.waitsForKey(provider) ? 'needs_key' : 'ready' },
    };
  }

  close() {
    this.closed = true;
    this.unfollow?.();
    clearTimeout(this.timer); clearTimeout(this.checking);
    this.pass?.stop.abort();
    this.finder.close();
    this.sources.returning.close();
  }
}
