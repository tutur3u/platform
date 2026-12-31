import { chatGuard } from '../chat/observation';
import { linkedElsewhere } from '../chat/left-out';
import { linkedStill, linkedYes } from '../chat/linked-choice';
import { sayOnlyInside } from '../chat/outside-titles';
import { type Reach, reachOf } from '../chat/scope-links';
import { type Given, givenOf } from '../chat/given';
import { timeAnswer } from '../chat/speed';
import { placeOf } from '../models/saved';
import { checkMade } from '../secrets/hidden';
import { redactStoredText as redactOutline } from '../secrets/redact';
import type { Store, StoredRecord } from '../db/store';
import { tidyBirthday } from '../domain/birthday';
import { desktopRecord } from '../domain/desktop-records';
import { LIMITS, parseRecord, type RecordData } from '../domain/fields';
import type { EmbeddingService } from '../embeddings/service';
import { LumenError } from '../errors';
import { flattenRecord } from '../llm/json-reply';
import type { Logger } from '../logs/logger';
import { asOneWork } from '../net/offline';
import type { UsageStore } from '../usage/service';
import type { UsageCharge } from '../usage/types';
import { generationErrorCode, logAiCall, type TokenUsage } from './ai-logging';
import { keptWith, recall } from '../mind/recall';
import { goesAlong } from '../mind/still-there';
import { noteStep } from '../mind/step-log';
import { NOTHING_RULE, ORGANIZATION_RULE, organizationLens } from '../profile/lens';
import { holding, mostTokens, unknownCost } from './counted';
import { type Evidence, evidenceFor, type EvidenceOptions } from '../retrieval/context';
import { pageContext, tagsGoAlong as pageGoesAlong } from '../chat-page/context';
import { recalledWith, tagsGoAlong, withTags } from '../chat-tags/context';
import { notesOf, taggedOutside } from '../chat-tags/note';
import { SPARE_CHARS } from '../retrieval/pick';
import { searchPool } from '../retrieval/pool';
import { methods } from '../retrieval/types';
import type { Lookups, LookupStart } from '../lookups/chat';
import { CHANGED, changedRecords } from '../facts/changes';
import { localDay } from '../facts/dates';
import { asksChanges, dueIn, periodsIn } from '../facts/when';
import { agendaFor } from './ask-agenda';
import type { AskRequest } from './ask-request';
import { DATE_RULES, todayWords } from './ask-now';
import { blendDates } from './ask-order';
import { ASK, type AskSource, askContext, inCharacters, askRecords, mergeRecords, newestRecords } from './ask-context';
import { watchAnswer } from './answer-watch';
import { openConversation } from './conversation';
import { afterOutline } from './after-outline';
import { answerCharges } from './answer-charges';
import { beginOpening, type DailyLimit, mayOpen } from './opening';
import { quietTurns } from './quiet-turns';
import { orInWords } from './refused-file';
import { fitConversation, fitPlain } from './conversation-room';
import { duplicateLook } from './duplicates';
import { emptyFields } from './empty-fields';
import { generatePlan } from './generate-plan';
import { followUp, newEvidence, withConversation } from './follow-up';
import { Readiness, type ReadinessLimits } from './readiness';
import { recordAccess, type Through } from './record-access';
import { growsWith } from './request-kind';
import { withoutKeys } from './without-keys';
import { warmUp } from './warm';
import { widest } from './widest';
import { sentBefore } from './sent-before';
import { Places } from './places';
import { type ModelSetting, modelSetting, noneErased, stillChosen, turnedOff } from './chosen-model';
import { askMessages } from './ask-message';
import { chatKind, outlineRules } from './plain-chat';
import { AskSession, WITHOUT_ASKING } from '../chat-asks/session';
import { beganWith } from '../chat-asks/language';
import { writtenIn } from '../chat-asks/words';
import { answerWithWeb, earlierPages, webCame, webStart, webWarning } from '../web/start';
import { CHAT_LOOKUPS } from '../lookups/types';
import { countLine, questionLanguage } from './ask-totals';
import { recordsBehind } from '../questions/behind';
import { WebOffer } from '../web/offer';
import { previewResponse } from './stream';
import { deadline, GENERATION_LIMITS, keyUnavailable, withinBound } from './limits';
import { type GenerateRequest, type Generator, LOCALES, type Locale, type ModelPicture, type TextInput } from './types';
import type { WorkspaceRequest } from './workspace-request';

export { GENERATION_LIMITS, keyUnavailable, withinBound };
export type { GenerateRequest, ReadinessLimits };

export class GenerationService {
  private readonly places = new Places();
  /** Requests on this computer that nobody is waiting for. They stop when a person asks something. */
  private readonly unattended = new Set<AbortController>();
  private readonly generators = new Map<string, Generator>();

  private readonly readiness: Readiness;

  /** The clock of this computer. Tests set their own day. */
  now: () => number = Date.now;
  /** The daily limit for what Lumen asks a cloud model by itself. A first message counts for it, and there is none once it is reached. */
  daily?: DailyLimit;

  /** What models that can use tools may look up for a question in a chat. Set by the app. */
  lookups?: Lookups;
  /** Whether nothing of this project goes to a provider any more; see `NotToOurs`. */
  closed: (id: string) => boolean = () => false;

  private readonly over = new AbortController();

  constructor(
    private readonly store: Store,
    generators: Generator[],
    limits: ReadinessLimits = {},
    private readonly logger?: Logger,
    private readonly embeddings?: EmbeddingService,
    readonly usage?: UsageStore,
    /** Called with the provider of every request that leaves, once nothing stops it any more. */
    private readonly left?: (provider: string) => void
  ) {
    for (const generator of generators) this.generators.set(generator.id, withoutKeys(generator, (model) => placeOf(store, generator.id, model, Boolean(generator.local)) !== 'device'));
    if (embeddings) embeddings.answering = () => this.places.busy;
    this.readiness = new Readiness(limits);
  }

  /** Its project was closed or deleted: what runs stops, and nothing is sent to a model any more, whoever asks. */
  close() { this.over.abort(); }

  private open(signal?: AbortSignal) {
    if (this.over.signal.aborted) throw new LumenError('workspace_deleted', 410);
    return signal ? AbortSignal.any([this.over.signal, signal]) : this.over.signal;
  }

  /** A person's request takes the slot. A local model answers one at a time, so unattended work gives way and runs again later. */
  private begin(answer?: 'local' | 'online') {
    const leave = this.places.take(answer);
    for (const turn of this.unattended) turn.abort();
    return leave;
  }

  /**
   * The generators and whether each is ready. No saved key is read for this. A readiness that takes longer than
   * the bound (a local server that hangs) is reported as not ready and still being checked.
   */
  async providers() {
    return Promise.all(
      [...this.generators.values()].map(async (generator) => {
        const state = await this.readiness.of(generator);
        return {
          id: generator.id,
          label: generator.label,
          defaultModel: generator.defaultModel,
          local: generator.local === true,
          canAnswer: Boolean(generator.prepareText),
          ...state,
        };
      })
    );
  }

  /** What a provider is, when it can answer in text. */
  describe(id: string) {
    const generator = this.generators.get(id);
    return generator?.prepareText ? { label: generator.label, defaultModel: generator.defaultModel, local: generator.local === true } : null;
  }

  /** Whether one cloud provider could be asked right now. No saved key is read for this, and nobody is asked. */
  isReady = async (id: string) => { const generator = this.generators.get(id); return Boolean(generator && !generator.local) && (await this.readiness.of(generator!)).ready; };
  sees = async (id: string, model: string) => await this.generators.get(id)?.sees?.(model) ?? false;
  /** Whether a model gets the requests written for large ones; see `growsWith`. Asks its server for the size and loads nothing. */
  async large(id: string, model: string) {
    const generator = this.generators.get(id);
    return Boolean(generator) && growsWith(generator!, { bytes: generator!.local ? await generator!.bytes?.(model || generator!.defaultModel) : undefined });
  }

  /** Whether background work with `id` has to wait until its saved key was used once. Asks nobody. */
  waitsForKey = (id: string) => this.generators.get(id)?.waits?.() ?? false;
  warm = (id: string, model: string) => warmUp(this.generators.get(id), model, this.places.busy, this.over.signal);

  /** The check that the model of a job is still the one its setting names; see `stillChosen`. */
  private still(generator: Generator, model: string, setting: ModelSetting) {
    return stillChosen(setting, { provider: generator.id, model, defaultModel: generator.defaultModel });
  }

  /** The last check before a request leaves, and word that it does. */
  private leaving(generator: Generator, still?: () => void) {
    return () => { still?.(); this.left?.(generator.id); };
  }

  private plan(request: GenerateRequest) {
    return generatePlan({ generators: this.generators, store: this.store, now: this.now, still: (...of) => this.still(...of) }, request);
  }

  async run(
    request: GenerateRequest,
    asked?: AbortSignal
  ): Promise<{ records: StoredRecord[]; skipped: number; items?: RecordData[]; usage?: UsageCharge }> {
    const signal = this.open(asked);
    const { generator, collection, input } = this.plan(request);
    const { instruction, model, count } = input;
    const log = { collectionId: collection.id, provider: generator.id, model, requested: count };
    const preview = request.preview ?? false;
    let created = 0;
    let skipped = 0;
    let errorCode: string | null = null;
    let hasSlot = false;
    let usage: UsageCharge | undefined;
    try {
      const items = await logAiCall<unknown[]>(
        this.logger,
        'generate',
        { provider: generator.id, model },
        () => instruction,
        (result) => result?.length ?? 0,
        async (onUsage) => {
          // A keychain prompt must not take the generation slot or start paid work after cancellation.
          const generate = generator.prepare
            ? await withinBound(generator.prepare(model), this.readiness.limits.readinessMs, signal, generator.reading)
            : (input: Parameters<Generator['generate']>[0]) => generator.generate(input);
          if (signal?.aborted) throw keyUnavailable();
          input.still();
          this.begin();
          hasSlot = true;

          return generate({
            ...input,
            still: this.leaving(generator, input.still),
            onUsage,
            // The provider stops at its timeout or when the request is cancelled.
            signal: AbortSignal.any([deadline(generator), ...(signal ? [signal] : [])]),
          });
        },
        (used, metrics) => { if (hasSlot) usage = this.usage?.record('generate', generator.id, model, used, undefined, { datasetId: collection.id }, metrics); }
      );
      const valid: RecordData[] = [];
      for (const item of items.slice(0, count)) {
        try {
          const data = desktopRecord(collection.id, collection.fields, tidyBirthday(collection.id, parseRecord(collection.fields, flattenRecord(item))));
          valid.push(checkMade(data, input.examples));
        } catch (error) {
          if (!(error instanceof LumenError)) throw error;
        }
      }
      skipped = Math.min(items.length, count) - valid.length;
      if (!valid.length) throw new LumenError('generation_empty', 502);
      if (preview) return { records: [], items: valid, skipped, ...(usage && request.includeUsage ? { usage } : {}) };
      const records = this.store.createRecords(collection.id, valid, generator.id === 'sample' ? 'system' : 'model', model);
      created = records.length;
      return { records, skipped, ...(usage && request.includeUsage ? { usage } : {}) };
    } catch (error) {
      errorCode = generationErrorCode(error);
      throw error instanceof LumenError ? error : new LumenError(errorCode, 502);
    } finally {
      if (hasSlot) this.places.alone = false;
      this.logger?.log(errorCode ? 'error' : 'info', 'generation', 'run',
        errorCode ? 'Generation failed' : 'Generation completed', { ...log, created, skipped, preview, errorCode });
      // The local generation history keeps its metadata for existing readers.
      if (errorCode !== 'generation_busy') this.store.logGeneration({ ...log, created, error: errorCode });
    }
  }

  async stream(request: GenerateRequest, asked?: AbortSignal): Promise<Response> {
    const signal = this.open(asked);
    const { generator, collection, input } = this.plan(request);
    const { model, count } = input;
    const log = { collectionId: collection.id, provider: generator.id, model, requested: count };
    if (this.places.busy) throw new LumenError('generation_busy', 409);
    let generate: Generator['stream'];
    try {
      if (generator.prepareStream) {
        generate = await withinBound(generator.prepareStream(model), this.readiness.limits.readinessMs, signal, generator.reading);
      } else if (generator.stream) {
        generate = generator.stream.bind(generator);
      } else {
        const run = generator.prepare
          ? await withinBound(generator.prepare(model), this.readiness.limits.readinessMs, signal, generator.reading)
          : generator.generate.bind(generator);
        generate = async (value, output) => {
          for (const item of (await run(value)).slice(0, count)) output.add(item);
        };
      }
      if (signal?.aborted) throw keyUnavailable();
      input.still();
    } catch (error) {
      return previewResponse(count, signal, () => { throw error; }, async () => {
        const errorCode = generationErrorCode(error);
        this.logPreview(log, 0, errorCode);
        await logAiCall(this.logger, 'generate', { provider: generator.id, model }, undefined, () => 0, async () => { throw error; });
      });
    }
    this.begin();
    return previewResponse(count, signal, (item) => {
      const data = desktopRecord(collection.id, collection.fields, tidyBirthday(collection.id, parseRecord(collection.fields, flattenRecord(item))));
      this.store.links.checkRelations(collection.fields, data);
      return checkMade(data, input.examples);
    }, async (records, progress, transport) => {
      let errorCode: string | null = null;
      try {
        await logAiCall(this.logger, 'generate', { provider: generator.id, model }, undefined,
          () => progress.received + progress.skipped, async (onUsage) => {
            const runSignal = AbortSignal.any([transport, deadline(generator)]);
            try {
              runSignal.throwIfAborted();
              await generate({ ...input, still: this.leaving(generator, input.still), onUsage, signal: runSignal }, records);
              runSignal.throwIfAborted();
            } catch (error) {
              if (runSignal.aborted) throw new LumenError('provider_timeout', 504);
              throw error;
            }
            if (!progress.received) throw new LumenError('generation_empty', 502);
          }, (used, metrics) => {
            const usage = this.usage?.record('generate', generator.id, model, used, undefined, { datasetId: collection.id }, metrics);
            if (request.includeUsage && usage) progress.usage = usage;
          });
      } catch (error) {
        errorCode = generationErrorCode(error);
        throw error;
      } finally {
        this.places.alone = false;
        this.logPreview(log, progress.skipped, errorCode);
      }
    });
  }

  private logPreview(
    log: { collectionId: string; provider: string; model: string; requested: number },
    skipped: number,
    errorCode: string | null
  ) {
    this.logger?.log(errorCode ? 'error' : 'info', 'generation', 'run',
      errorCode ? 'Generation failed' : 'Generation completed', { ...log, created: 0, skipped, preview: true, errorCode });
    this.store.logGeneration({ ...log, created: 0, error: errorCode });
  }

  workspaceText = (request: WorkspaceRequest, asked?: AbortSignal) => asOneWork(() => this.writeText(request, asked));
  private async writeText(request: WorkspaceRequest, asked?: AbortSignal) {
    const signal = this.open(asked);
    const generator = this.generators.get(request.provider);
    if (!generator?.prepareText) throw new LumenError('cannot_answer');
    const model = request.model.trim() || generator.defaultModel;
    if (!model || model.length > 200) throw new LumenError('invalid_model');
    const chosen = request.still ?? (request.setting && this.still(generator, model, request.setting));
    const still = () => { chosen?.(); request.kept?.(); };
    const use = request.background && !request.asks ? 'background' : 'person';
    const prepare = await withinBound(generator.prepareText(model, use), this.readiness.limits.readinessMs, signal, generator.reading);
    if (signal?.aborted) throw keyUnavailable();
    const turn = new AbortController();
    if (!request.background) this.begin();
    else if (this.places.busy) throw new LumenError('generation_busy', 409);
    else if (generator.local) this.unattended.add(turn);
    let usage: UsageCharge | undefined;
    const place = placeOf(this.store, generator.id, model, Boolean(generator.local));
    const held = holding(still, request, () => this.usage?.ordinary(generator.id, model, mostTokens(model, request)) ?? null);
    try {
      const runSignal = AbortSignal.any([deadline(generator), turn.signal, ...(signal ? [signal] : [])]);
      still();
      const text = await logAiCall(this.logger, 'generate', { provider: generator.id, model }, undefined, () => 0,
        async (onUsage) => {
          const reply = await prepare({
            system: request.system,
            messages: [{ role: 'user', content: request.prompt }],
            signal: runSignal, still: this.leaving(generator, held.still), unsent: held.unsent, onUsage, format: request.format, whole: request.operation === 'process', effort: request.effort, moreRoom: request.moreRoom,
          });
          if (!reply.trim()) throw new LumenError('generation_empty', 502);
          return reply;
        }, (used, metrics) => {
          usage = this.usage?.record(request.operation, generator.id, model, used, request.threadId, request, metrics);
          const cost = usage?.costUsd ?? null;
          const about = cost ?? (usage && this.usage?.ordinary(generator.id, model, usage)) ?? null;
          held.settle(cost, about, metrics.errorCode);
          if (request.step) noteStep(this.store, { ...request.step, provider: generator.id, model, place, ms: metrics.durationMs, costUsd: cost ?? unknownCost(metrics.errorCode), failed: Boolean(metrics.errorCode) }, this.logger);
        }
      );
      return { text: text.slice(0, 40_000), model, usage };
    } catch (error) {
      throw turn.signal.aborted ? new LumenError('generation_busy', 409) : error;
    } finally {
      held.end();
      this.unattended.delete(turn);
      if (!request.background) this.places.alone = false;
    }
  }

  /**
   * Answers a question about a collection's records with the chosen model, which gets the
   * question and a numbered set of base and linked records. Cited numbers come back as record ids.
   */
  ask = (request: AskRequest, asked?: AbortSignal) => asOneWork(() => this.answerTo(request, asked));
  private async answerTo(request: AskRequest, asked?: AbortSignal) {
    const signal = this.open(asked);
    const generator = this.generators.get(request.provider);
    if (!generator) throw new LumenError('unknown_provider');
    const prepareText = generator.prepareText;
    if (!prepareText) throw new LumenError('cannot_answer');
    const question = String(request.question ?? '').trim();
    if (!question || question.length > ASK.question) throw new LumenError('invalid_question');
    const model = String(request.model || generator.defaultModel).trim();
    if (!model || model.length > 200) throw new LumenError('invalid_model');
    if (request.threadId && !request.observed) throw new LumenError('invalid_request');
    const setting = modelSetting(this.store, 'ask');
    const chosen = this.still(generator, model, { ...setting, seen: request.chosen ?? setting.seen });
    const [kept, outlined] = [noneErased(this.store), afterOutline(this.store)];
    // Only a yes from when the question was sent that still counts now. The whole answer goes by it, and one that began with linked records ends when they are left out before it has everything it asks for, also when they are included again.
    const yes = !request.threadId ? null : request.linked === undefined ? linkedYes(this.store, request.threadId) : request.linked;
    const linkedToo = Boolean(request.threadId && linkedStill(this.store, request.threadId, yes));
    const still = () => {
      chosen();
      kept();
      if (linkedToo && !linkedStill(this.store, request.threadId!, yes)) throw new LumenError('chat_stale', 409);
    };
    const guard = request.threadId && request.observed ? chatGuard(this.store, request.threadId, request.observed) : undefined;
    guard?.();
    const scope = request.threadId ? request.observed?.scope : undefined;
    const [along, pageAlong] = [tagsGoAlong(this.store, request, scope), pageGoesAlong(this.store, request, scope)];
    const collection = !scope && request.collectionId ? this.store.getCollection(request.collectionId) : undefined;
    const collectionIds = scope ? (scope.kind === 'collections' ? scope.ids : undefined) : request.collectionIds;
    const collections = collection ? [collection] : collectionIds?.length
      ? collectionIds.map((id) => this.store.getCollection(id))
      : this.store.listCollections();
    const ids = scope ? (scope.kind === 'records' ? scope.ids : undefined) : request.recordIds;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > ASK.records || ids.some((id) => typeof id !== 'string'))) {
      throw new LumenError('invalid_request');
    }
    const trace = request.trace;
    const now = this.now();
    const saved = ids ? askRecords(this.store, ids as string[], collection?.id)
      : newestRecords(this.store, collections, ASK.records, now);
    const kind = chatKind(request, ids, question, saved.length);
    if (!saved.length && (!request.threadId || ids)) throw new LumenError('nothing_to_ask');
    /** Each request for this answer by itself. */
    const charges = answerCharges(() => opening?.end());
    const charge = (used: TokenUsage, metrics: { durationMs: number; errorCode?: string }) => { charges.add(this.usage?.record('ask', generator.id, model, used, request.threadId, { datasetId: collections.length === 1 ? collections[0]?.id : undefined }, metrics)); };
    let opening: ReturnType<typeof beginOpening> | undefined;
    const locale: Locale = LOCALES.find((item) => item === request.locale) ?? 'en';
    /** An answer to a card repeats the card, so the person's own words decide the language. */
    const began = request.written === undefined ? undefined : beganWith(request.turns ?? [], request.written);
    const words = questionLanguage(request.lookup?.heard.trim() || (began?.text ?? question), locale);
    const today = todayWords(now, words);
    let leave: (() => void) | undefined;
    let lookups: ReturnType<LookupStart> | undefined;
    const watch = watchAnswer(() => turnedOff(setting) || (generator.keyRemoved?.() ?? false));
    let tagsThere = () => {};
    const sending = this.leaving(generator, () => { still(); pageAlong(); along(); tagsThere(); watch.sent(); });
    try {
      let answer: (input: TextInput) => Promise<string>;
      try {
        answer = await withinBound(prepareText.call(generator, model), this.readiness.limits.readinessMs, signal, generator.reading);
      } catch (error) {
        throw error instanceof LumenError ? error : new LumenError('generation_failed', 502);
      }
      if (signal?.aborted) throw keyUnavailable();
      still();
      leave = this.begin(request.threadId ? generator.local ? 'local' : 'online' : undefined);

      const look = request.threadId && request.observed && !generator.local && !kind.small ? this.lookups?.(generator.id, model, request.observed.scope) : undefined;
      const runSignal = AbortSignal.any([deadline(generator, look?.web ? 3 : look ? 2 : 1), watch.signal, ...(signal ? [signal] : [])]);
      // First, as a model that is not in memory takes longer than all the rest. That time belongs to no search.
      const window = await generator.room?.(model, runSignal);
      const plain = !growsWith(generator, window);
      const chat = kind.of(plain);
      const records = chat ? [] : saved;
      if (!chat) trace?.mark('search');
      guard?.();
      const singleCollection = collections.length === 1 ? collections[0] : undefined;
      if (request.onOpening && !chat && mayOpen({ store: this.store, generator, model, question, later: Boolean(request.turns?.length), usage: this.usage, daily: this.daily })) {
        opening = beginOpening({ answer, generator, model, question, locale: words, signal: runSignal, still, show: request.onOpening,
          logger: this.logger, usage: this.usage, daily: this.daily, threadId: request.threadId, datasetId: singleCollection?.id });
      }
      const stored = this.store.getSetting('retrieval.method');
      const method = methods.find(item => item === stored) ?? 'classic';
      const everything = collections.length === this.store.listCollections().length;
      const ranked = ids === undefined && !chat && (singleCollection || everything) && (method === 'classic' || method === 'hybrid')
        ? await this.embeddings?.rankQuestion(question, singleCollection?.id ?? null, ASK.records, runSignal, request.threadId, () => trace?.mark('words'),
          (found) => { if (trace) { trace.activity.search = found; trace.tell({ now: 'search' }); } }, still, () => trace?.tell({ now: 'question' }))
        : undefined;
      runSignal.throwIfAborted();
      guard?.();
      const relevant = ranked?.length ? askRecords(this.store, ranked, singleCollection?.id) : [];
      // Every organization is part of an open question. One that the question names leaves the others out, and what the person picked is all read.
      const reach: Reach = request.expandLinks !== undefined ? request.expandLinks ? 'all' : 'none'
        : scope ? reachOf(scope, linkedToo) : ids ? 'none' : collection || collectionIds?.length ? 'inside' : 'all';
      const whole = !ids && !collectionIds?.length && !collection;
      /** The only datasets that anything may come from, also where a request follows no link at all, as a lookup does. */
      const within = !ids && !everything && !linkedToo && reach !== 'all' ? collections.map((item) => item.id) : undefined;
      const lensFor = (names: string) => organizationLens(this.store, whole ? names : '',
        reach === 'all' ? undefined : (id) => ids ? ids.includes(id) : collections.some((item) => item.id === this.store.getRecord(id).collectionId), whole, names);
      // A lookup searches with the words of the model. Once the person's name an organization, only they count: the model's could let in one that was left out.
      const heard = request.lookup && lensFor(request.lookup.heard);
      const lens = heard?.asked.size ? heard : lensFor(request.names ?? question);
      const opened = pageContext(this.store, request.page, question, { scope, lens }, now, words);
      const pictures = await request.pictures?.({ provider: generator.id, model }, runSignal) ?? new Map<string, ModelPicture>();
      const tagged = { ...taggedOutside(request.turns ?? [], !ids && everything ? undefined : scope), asked: new Set<string>() };
      const newest = ids || chat ? records : newestRecords(this.store, collections, LIMITS.records, now);
      const access = (through?: Through) => recordAccess(this.store, { scope: ids ? { kind: 'records', ids: ids as string[] } : everything ? { kind: 'all' } : { kind: 'collections', ids: collections.map((item) => item.id) }, links: reach, tagged }, lens, through);
      const quiet = quietTurns(this.store, access);
      const tags = withTags(this.store, opened, request.tags,
        { question, scope, everything: !ids && everything, threadId: request.threadId, now, language: words, tokens: window?.tokens, records: tagged.asked, before: tagged, access: access(), quiet });
      const { page } = tags;
      // Once something was tagged from elsewhere, each record says which dataset it is from.
      const apart = tags.apart(access());
      const only = apart.size ? undefined : singleCollection;
      const readable = access();
      const talk = openConversation(this.store, request.turns ?? [], { lens, collectionId: only?.id, access, plain, quiet, numbers: request.lookup?.numbers, whole: request.lookup?.whole });
      const said = () => plain ? undefined : followUp(question, talk.said);
      const known = (focus?: string) => recall(this.store, { question, language: words, threadId: request.threadId, everything: !ids && everything, lens, focus, access: access(), quiet });
      const { budget: room, contextTokens } = (plain ? fitPlain : fitConversation)(talk, window, [`${DATE_RULES.join('\n')}\n${today}\n${question}\n${lens.active ? `${ORGANIZATION_RULE}\n${NOTHING_RULE}` : ''}${page?.reserve ?? ''}`,
        `${countLine(collections, ids && records.length, [])}\n${guard?.(true, { locale, tokens: window?.tokens }) ?? ''}${known(said()?.about).text}${tags.text()}`], pictures);
      if (request.turns) trace?.mark('history', talk.said.length);
      if (talk.shortened) trace?.mark('shortened', talk.shortened);
      guard?.();
      // The dates are worked out by code, so the model does not have to count days.
      const periods = periodsIn(question, now);
      // For days that include today, what is true now is the answer, also what was due before them.
      const day = localDay(now);
      const written = periods.length && asksChanges(question)
        ? changedRecords(this.store, periods, { collections: collections.map((item) => item.id), ids: ids as string[] | undefined }, now).filter((id) => !lens.named.size || !lens.out(this.store.getRecord(id))) : [];
      const changed = askRecords(this.store, written.slice(0, CHANGED), collection?.id);
      const listed = () => agendaFor(this.store, { collections: chat ? [] : collections, ids: ids as string[] | undefined }, now, room ? { ...room, most: room.most / 5 } : { most: Infinity, size: (line) => line.length }, words, lens, dueIn(question, periods));
      let agenda = listed();
      // What is due then stands in the list, with the days it was looked up for.
      const elsewhen = () => agenda.answers ? [] : periods.filter(({ from, until }) => (from && from > day) || (until && until < day));
      const budget = room && { ...room, most: room.most - agenda.size };
      const byDate = (matches: StoredRecord[]) => lens.order(blendDates(this.store, matches, now));
      // Keep explicit selections closed. Otherwise what matches the question comes first, however old it is.
      // Records of organizations the question leaves out go before the search, which may add everything it was given.
      const allowed = (list: StoredRecord[]) => lens.active ? list.filter((record) => !lens.out(record)) : list;
      // A question that Lumen offered brings the records it was made from, where this chat may read them.
      const behind = ids ? [] : allowed(askRecords(this.store, recordsBehind(this.store, question).slice(0, 20), collection?.id)).filter(({ collectionId }) => collections.some(({ id }) => id === collectionId));
      const pool = ids ? records : mergeRecords(behind, searchPool(question, allowed(relevant), allowed(newest), ASK.searched));
      const changedThen = new Set(written);
      const search = (asked: string, from: StoredRecord[], near: string[], more: Partial<EvidenceOptions>) => evidenceFor(this.store, from, asked, method === 'classic' ? 'hybrid' : method, near, {
        tokens: contextTokens, links: reach === 'inside' ? readable.inScope : reach === 'all', whole: method === 'classic', closed: Boolean(ids), order: byDate, about: lens.asked, ...more,
      });
      const follow = said();
      const own = search(question, pool, ranked ?? [], { first: [...changed, ...behind], ...(behind.length && { about: new Set([...lens.asked, ...behind.map(({ id }) => id)]) }),
        others: ids ? records : follow ? byDate(relevant).slice(0, 20) : method === 'classic' ? mergeRecords(byDate(relevant), lens.order(records)) : lens.order(records).slice(0, 20) });
      // A follow-up is also searched for with what the last answer was about. What was sent before is not sent again.
      const matched = follow && !ids ? withConversation(own, search(follow.search, searchPool(follow.search, [], allowed(newest), ASK.searched), [], {}), lens.placed) : own;
      const renewed = talk.changed();
      /** Which records may be the same thing. It is about what the plain request found, so more matches never take its place. */
      let near: ReturnType<typeof duplicateLook> | undefined;
      /** What goes out with this evidence, as far as the room goes. */
      const gather = (matched: Evidence) => {
        const found = page?.first(matched, { budget, tokens: contextTokens }) ?? matched;
        const asked = new Set(matched.selected.map(({ id }) => id));
        // In a small dataset every question gets all records. One that so far only came along has to be matched to bring more.
        const cameAlong = (id: string) => !matched.matched.has(id) && talk.came(id);
        /** Whether the question alone would not send this record now. Then it names nothing from outside the datasets of the chat. */
        const closed = (id: string) => page?.brings(id) || apart.has(id) || !asked.has(id) || cameAlong(id);
        const holds = (record: StoredRecord) => talk.holds(record, found.hits.get(record.id), periods, changedThen.has(record.id), closed(record.id));
        const reached = new Map([...found.links].map(([from, ids]) => [from, cameAlong(from) || apart.has(from) ? ids.filter((id) => readable.inScope(id)) : ids] as const).filter(([, ids]) => ids.length));
        // A lookup brings what it was asked for. What may be the same is only looked for around the question of the person.
        const twins = request.lookup ? undefined : (near ??= duplicateLook(this.store, { question, found: [...found.selected, ...[...talk.ids].flatMap((id) => readable.read(id) ?? [])], about: talk.about }, access));
        const { selected: fresh, lead, hits, links, before } = newEvidence(this.store, { ...found, links: reached }, [...renewed, ...(twins?.bring ?? []).filter((record) => !holds(record))], holds, contextTokens, talk.used());
        const selected = tags.first(fresh);
        const context = selected.length || before.size ? askContext(this.store, selected, only?.id, reach !== 'none' && links, hits, budget, { periods, changed: changedThen, lead, language: words }, lens,
          talk.ids.size || request.lookup ? { holds, links: before } : undefined, (from, to) => ((reach !== 'inside' && !apart.has(from)) || readable.inScope(to) || readable.chosen(to)) && (page?.mayName(from, to) ?? true)) : { numbered: [], sent: [], left: budget?.most ?? ASK.chars };
        const beside = tags.elsewhere().filter((id) => !within?.includes(id));
        const given: Given = { ...talk.given(context.numbered.map(({ id }, at) => {
          const hit = hits.get(id);
          return { id, version: talk.version(id), ...context.sent[at], ...(hit ? { part: talk.part(this.store.getRecord(id), hit) } : {}), ...(periods.length ? { dated: true as const } : {}),
            ...(!context.sent[at]?.from && closed(id) && (page?.brings(id) || talk.paged(id)) ? { page: true as const } : {}) };
        }), agenda.ids.filter((id) => !context.numbered.some((item) => item.id === id)), now, periods, budget ? { ...budget, most: context.left } : { ...inCharacters, most: context.left }, words), ...(within ? { within: [...within, ...beside] } : {}), ...(beside.length ? { tagged: beside } : {}), ...(tagged.limits ? { limits: tagged.limits } : {}) };
        return { found, holds, near: twins, hits, before, context, given };
      };
      // A provider's model has room for more. With a page or an earlier answer in the request, that room is shared with them.
      const { found, holds, near: twins, hits, before, context, given } = widest(generator.local || page || follow ? [] : SPARE_CHARS, gather(matched), (chars) => gather(own.widen(chars)));
      if (trace) trace.activity.given = given;
      const last = request.turns?.at(-1);
      if (trace && last && within && (!readable.heldTo(givenOf(last.activity)) || readable.apart(givenOf(last.activity), request.turns!.flatMap(({ activity }) => notesOf(activity))))) trace.activity.apart = true;
      tags.settle(given);
      const had = new Set([...before.keys(), ...context.numbered.map(({ id }) => id), ...talk.ids]);
      const left = new Set([...found.selected.slice(0, found.lead).map(({ id }) => id), ...written].filter((id) => !had.has(id))).size;
      /** The files whose pictures go along, in the order of their numbers. */
      let shown: string[] = [];
      /** The person's own words and what they chose for the chat stay as they are. */
      const held = (made: ReturnType<typeof askMessages>, chosen: string) => sayOnlyInside(this.store, made,
        { within, apart, inScope: readable.inScope, own: [request.written ?? question, chosen, ...(request.turns ?? []).map(writtenIn)].join('\n') });
      /** The request as it is right now: what was deleted or moved while it was prepared is not in it. */
      const compose = (chosen = '', remembered = '', outline?: string) => held(askMessages(this.store, talk.write(given, periods), {
        question, locale, now, today, agenda, readable: access(), lens, collections, apart, chosen: ids && records.length, renewed: renewed.map(({ id }) => id),
        rules: { collection: only, outline, periods, elsewhen: elsewhen(), changed: changed.length > 0, left },
        page: page && ((numberOf) => { shown = page.shows(pictures, numberOf); return page.lines(numberOf); }), duplicates: twins?.lines, empty: (numberOf) => emptyFields(this.store, question, [...talk.ids], access(), numberOf, words),
        // Only when that message goes along itself.
        ...(began && { began: !began.turn || talk.said.some((turn) => turn.question === began.turn!.question) ? began.text : '' }),
        chat, lookups: look?.rules, ...(plain ? { plain: { excerpts: method !== 'classic' || hits.size > 0 } } : {}),
      }, chosen + remembered), chosen);
      let sent = compose(); pageAlong(sent.numberOf, lens); along(tags.note(sent.numberOf)); tagsThere = tags.there(tags.note(sent.numberOf), quiet);
      if (request.lookup) {
        // Empty fields are not in a record, so the lookup says itself what the person asks for and what is not there.
        const empty = emptyFields(this.store, request.lookup.heard, context.numbered.map(({ id }) => id), access(), sent.numberOf, words);
        request.lookup.found({ ...sent, notes: sent.notes + empty.above + empty.after, given, known: found.selected.filter(holds).map(({ id }) => id), mentioned: lens.mentioned() });
        return { answer: '', citations: [], sources: [] };
      }
      const sources = () => sent.sources.filter((source) => source !== undefined);
      // Everything that could be sent has been chosen now. Lumen says what it left out, as a model often does not.
      if (trace) trace.activity.leftOut = lens.leftOut(relevant, ASK.searched);
      // Linked records can come from outside the search, so what was read is always part of what was looked at.
      const looked = new Set([...pool, ...sources()].map((record) => record.id)).size;
      trace?.places(sources());
      if (!chat || sources().length) trace?.mark('context', sources().length, looked || undefined);
      const linked = sources().filter((item) => item.linked).length;
      if (linked) trace?.mark('links', linked);
      if (left) trace?.mark('left', left);
      const belongs = lens.told(sources());
      if (belongs) trace?.mark('belongs', belongs);
      if (sent.missing) trace?.mark('facts', sent.missing);
      if (!chat && trace?.activity.mode === 'research') {
        trace.mark('outline');
        runSignal.throwIfAborted();
        guard?.();
        still();
        const versions = () => new Set(sources().map(({ id }) => `${id} ${talk.version(id)}`));
        const planned = versions();
        const outline = await logAiCall(this.logger, 'ask', { provider: generator.id, model }, undefined,
          () => sources().length, (report) => watch.run(answer({
          system: outlineRules(locale),
          messages: [{ role: 'user', content: JSON.stringify({ question, records: sent.evidence, today: sent.when }) }],
          signal: runSignal, still: sending, unsent: charges.unsent, onUsage: report, maxOutputTokens: 800,
        })), charge); outlined.came();
        runSignal.throwIfAborted();
        // A plan can repeat a record. When one was deleted or changed while it was written, the answer does without it.
        agenda = listed();
        sent = compose();
        const now = versions();
        if ([...planned].every((version) => now.has(version))) trace.activity.outline = redactOutline(outline).trim().slice(0, 1200);
      }
      trace?.mark('answer');
      runSignal.throwIfAborted();
      const background = known(follow?.about);
      const rereadTags = () => tags.again({ access: access(), quiet: quietTurns(this.store, access) }); rereadTags();
      const recalled = recalledWith(background.used, tags.chats());
      let came = false;
      if (recalled?.profile) trace?.mark('profile');
      if (recalled?.memories) trace?.mark('memories', recalled.memories);
      if (recalled?.chats) trace?.mark('chats', new Set(recalled.chats.map(({ chat }) => chat)).size);
      const chosenNow = () => guard?.(true, { locale, tokens: contextTokens }) ?? '';
      let asker!: AskSession, offer: WebOffer | undefined;
      const prepare = ({ text, used }: ReturnType<typeof known>) => {
        const kept = keptWith(this.store, recalledWith(used, tags.chats()), quiet, request.observed?.studio, lens.mentioned());
        if (trace) trace.activity.recalled = kept;
        // An older chat comes along by itself or because it was tagged.
        came = webCame(this.store, request.turns, recalledWith(used, tags.chats())?.chats);
        sent = compose(chosenNow(), webWarning(came) + (look?.web ? earlierPages(request) : '') + text + tags.text(), trace?.activity.outline);
        const notes = tags.note(sent.numberOf);
        if (trace) Object.assign(trace.activity, { page: page?.note(sent.numberOf), tags: notes });
        still(); pageAlong(sent.numberOf, lens); along(notes);
        tagsThere = tags.there(notes, quiet);
        // A question that goes once more without its files starts its lookups anew, as its records have other numbers then.
        lookups?.close();
        asker = new AskSession(request.turns ?? [], locale, began?.text ?? question, sent.system);
        offer = look?.offers ? new WebOffer(locale, began?.text ?? question) : undefined;
        lookups = look?.({ scope: request.observed!.scope, heard: request.names ?? question, written: request.written, locale, chat: { id: request.threadId!, observed: request.observed!, linked: linkedToo } }, { numbers: sent.numbers, whole: talk.whole, sources: sent.sources, ...(look.web && { web: webStart(request, came, sent.messages) }),
          along: goesAlong(this.store, { turns: talk.said, recalled: used, kept }, chosenNow) }, runSignal, (step, count) => trace?.lookup(step, count));
      };
      await opening?.ready();
      prepare(background);
      const timer = timeAnswer();
      const write = () => logAiCall(
        this.logger,
        'ask',
        { provider: generator.id, model },
        undefined,
        () => sources().length,
        (onUsage) => watch.run(answer({
            system: sent.system,
            messages: sent.messages,
            ...(shown.length ? { pictures: shown.map((id) => pictures.get(id)!) } : {}),
            heads: sent.heads,
            ...(request.threadId ? { stable: sentBefore(this.store, request.threadId, `${generator.id} ${model}`, sent.system, sent.messages) } : {}),
            onUsage,
            answer: true,
            ...(lookups && { lookups: { tools: [...lookups.tools, asker.tool, ...(offer ? [offer.tool] : [])], ask: (...asked) => offer?.call(...asked) ?? asker.call(...asked), /* A file goes no more often than the person was told. */ unasked: WITHOUT_ASKING, rounds: shown.length ? Math.min(lookups.rounds, CHAT_LOOKUPS.rounds) : lookups.rounds, call: (name, input) => lookups!.call(name, input), rules: look!.rules, onRequest: charge }, onAgain: () => { trace?.again(); timer.again(); request.onAgain?.(); } }),
            effort: trace?.activity.mode === 'standard' ? 'low' : undefined,
            onStart: () => { timer.start(); request.onStart?.(); },
            onDelta: request.onDelta && ((part: string) => { timer.word(part); if (part.trim()) { opening?.answering(); trace?.answering(); } request.onDelta?.(part); }),
            onSummary: trace && trace.activity.mode !== 'standard' ? trace.summary : undefined,
            onThinking: trace && (generator.local || trace.activity.mode !== 'standard') ? trace.thinking : undefined,
            signal: runSignal, unsent: charges.unsent,
            still: () => { lookups?.check(); sending(); },
        })),
        (used, metrics) => {
          if (trace) trace.activity.speed = timer.done({ inputTokens: used.inputTokens, cacheReadTokens: used.cacheReadTokens, cacheWriteTokens: used.cacheWriteTokens, outputTokens: used.outputTokens, contextTokens });
          if (!lookups) charge(used, metrics);
        }
      );
      const text = await orInWords(write, pictures, () => { runSignal.throwIfAborted(); charges.refused(); rereadTags(); prepare(known(follow?.about)); });
      // A model that is cut off can end with an empty text, which is not an answer.
      this.open();
      trace?.answered();
      const { result, web, ask } = answerWithWeb(text, lookups, came, request.turns, sent, asker.card);
      if (trace) Object.assign(trace.activity, ask && { ask }, offer?.made && { webOffer: true }, lookups && { given: lookups.kept(given), recalled: lookups.besides(trace.activity.recalled) }, web && { web });
      const usage = await charges.paid();
      const all = lookups?.sources ?? sent.sources;
      // For the person only: what the records of this answer link to in other datasets, which stayed out.
      if (trace && within && scope) trace.activity.elsewhere = linkedElsewhere(this.store, within, (result.sources.length ? result.sources : all.filter((source) => source !== undefined)).map(({ id }) => id), apart);
      return { ...result, ...(request.threadId && usage ? { usage } : {}) };
    } catch (error) {
      const told = outlined.told(error);
      throw await charges.failed(opening?.halfway(told) ?? told, signal?.aborted);
    } finally {
      watch.end();
      lookups?.close();
      void opening?.end();
      leave?.();
    }
  }
}
