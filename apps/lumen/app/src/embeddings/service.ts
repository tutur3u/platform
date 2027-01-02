import { createHash } from 'node:crypto';
import type { LinkedRecord } from '../db/links';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { noneErased } from '../generate/chosen-model';
import { LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import { isLoopbackBaseURL, isSafeLocalModelId } from '../local-ai/catalog';
import { RunsHere } from '../local-ai/runs-here';
import type { Logger } from '../logs/logger';
import { noteStep } from '../mind/step-log';
import { placeOf } from '../models/saved';
import { redactPieces } from '../secrets/redact';
import { INDEX_ENDED } from '../shared/settings';
import type { UsageStore } from '../usage/service';
import type { Fetch } from '../net/pinned-fetch';
import type { BuiltinEmbeddings } from './builtin';
import { GEMMA, gemmaInput, type EmbeddingPurpose } from './gemma-config';
import { embeddingProvider } from './config';
import { type CloudAccess, type CloudConfig, cloudConfig, embedCloud, isCloud, outgoingTokens } from './cloud';
import { CloudChoice, endCloudChoice } from './cloud-choice';
import { CLOUD_EMBEDDINGS, cloudCost } from './cloud-models';
import { candidateText, type CandidateRow, EmbeddingIndex, type PendingEmbedding } from './index';
import { IndexKeeper, type Job } from './keeper';
import { embed, type EmbeddingConfig, passedOn, QUESTION_MS, RECORDS_MS } from './provider';
import type { CloudOffer, IndexStatus, QuestionSearch } from './types';

type IndexConfig = EmbeddingConfig | CloudConfig | { provider: 'builtin'; model: string; endpoint: string };

const INDEX_LIMIT = 2_000;
const BATCH_SIZE = 16;
const BATCH_CHARS = 64_000;
/** Less in the background, so a slow computer finishes each request. */
const KEEP_CHARS = 24_000;
const INDEX_TIMEOUT_MS = 45_000;
const FAILURE_BACKOFF_MS = 30_000;
const PASSED_ON = 'embeddings_passed_on';
const elsewhere = (config: IndexConfig) => config.provider !== 'builtin' && !isCloud(config) && !isLoopbackBaseURL(config.baseURL);
const KEY_LOOK_MS = 5_000;
/**
 * The lowest score worth showing, by meaning and by shared words. On two sets of invented records, at least 9 in 10
 * matches above these limits were related; without a limit, fewer than half were.
 */
const CLOSE = { embedding: 0.35, text: 0.2 } as const;

export class EmbeddingService {
  /** The index a person is filling now. */
  private busy?: string;
  private readonly failures = new Map<string, { code: string; retryAt: number }>();
  /** Whether a model is answering a person now. Set by the service that asks it. */
  answering: () => boolean = () => false;
  private questions = 0;
  /** A question that failed here is not tried again right away, because each try can take seconds. */
  private missed?: { key: string; code: string; retryAt: number };
  private closed = false;
  /** Requests on their way to a provider that may count them, each with what puts it in Usage. */
  private readonly underway = new Set<(errorCode: string) => void>();
  private keyLook?: ReturnType<typeof setInterval>;
  private readonly choice: CloudChoice;
  /** One keeps the index in use complete, and the other builds the next one beside it. */
  private readonly keeper: IndexKeeper;
  private readonly builder: IndexKeeper;
  private readonly indexData: EmbeddingIndex;

  constructor(
    private readonly store: Store,
    private readonly fetcher?: Fetch,
    private readonly logger?: Logger,
    private readonly builtin?: BuiltinEmbeddings,
    private readonly usage?: UsageStore,
    private readonly pace?: number,
    private readonly access?: CloudAccess,
    private readonly here = new RunsHere(() => store.staysHere, undefined, fetcher)
  ) {
    this.indexData = new EmbeddingIndex(store.db);
    this.choice = new CloudChoice(store);
    this.keeper = this.keep(() => this.config());
    this.builder = this.keep(() => this.nextConfig(), () => this.finish());
  }

  private keep(target: () => IndexConfig | undefined, settled?: () => void) {
    /** The state of the database when nothing was left to index. */
    const seen: { complete?: string } = {};
    return new IndexKeeper({
      key: () => {
        const config = target();
        return config && this.unattended(config) ? configKey(config) : undefined;
      },
      asking: () => {
        if (this.busy) return true;
        const config = target();
        // A model on the internet does not share this computer with the one that answers.
        return Boolean(config && !isCloud(config)) && (this.questions > 0 || this.answering());
      },
      next: (most, skip) => this.next(target(), seen, most, skip),
      settled,
    }, this.pace);
  }

  /** Keeps the index complete while Lumen is open: new, changed and imported records join it without a click. */
  start() {
    this.keeper.start();
    this.builder.start();
    // When the database is busy, the next look tries again.
    const look = () => void this.checkKey().catch(() => {});
    look();
    this.keyLook = setInterval(look, KEY_LOOK_MS * (this.pace ?? 1));
    this.keyLook.unref?.();
  }

  close() {
    clearInterval(this.keyLook);
    // Their answers come too late to be saved.
    for (const tell of this.underway) tell('cancelled');
    this.closed = true;
    this.keeper.close();
    this.builder.close();
  }

  /**
   * Records go to a model on this computer without a click, because choosing it asked for that. One on another computer
   * waits until a person has started the index with it once, and once more after the project stayed on this computer. One in
   * Ollama's cloud gets nothing. A provider on the internet has no config at all before a person confirmed it.
   */
  private unattended(config: IndexConfig) {
    if (passedOn(config)) return false;
    if (elsewhere(config) && this.store.getSetting(INDEX_ENDED)) return false;
    return config.provider === 'builtin' || isCloud(config) || (!elsewhere(config) && isSafeLocalModelId(config.model)) || this.indexData.used(config);
  }

  private next(config: IndexConfig | undefined, seen: { complete?: string }, most: number, skip: (item: string) => boolean): Job | undefined {
    if (!config) return undefined;
    const { db } = this.store;
    const version = JSON.stringify([configKey(config), db.query('PRAGMA data_version').get(), db.query('SELECT total_changes()').get()]);
    if (version === seen.complete) return undefined;
    let any = false;
    const batch = this.take(config, null, 0, Number.MAX_SAFE_INTEGER, most, KEEP_CHARS, (row) => {
      any = true;
      return skip(itemOf(row));
    });
    if (!batch.length) {
      if (!any) seen.complete = version;
      return undefined;
    }
    return { items: batch.map(({ row }) => itemOf(row)), run: async (signal, limitMs) => { await this.add(config, batch, signal, undefined, limitMs); } };
  }

  /**
   * A person who removes the key ends the agreement with it, whichever process removed it: another key saved later,
   * perhaps for chat alone, must not send records by itself. A key that only cannot be read now changes nothing.
   */
  private async checkKey() {
    if (this.closed) return;
    const used = this.cloudKey();
    if (!used || !this.access) return;
    const gone = await this.access.key(used.secret, 'background').then((key) => !key, () => false);
    if (gone && !this.closed) this.keyRemoved(used.config);
  }

  /**
   * The person removes keys in Lumen, and the providers in `secrets` lose the one in use. Told before that starts, so a key
   * saved right after it changes nothing. Always waits for the database, as any write does: while another process holds it,
   * neither the agreement nor the line in the audit can be saved, so no key may be removed.
   */
  keysLeaving(secrets: string[]) {
    try {
      this.store.db.transaction(() => {
        const used = this.cloudKey();
        if (used && secrets.includes(used.secret)) this.keyRemoved(used.config);
      }).immediate();
    } catch (error) {
      if (String((error as { code?: unknown }).code).startsWith('SQLITE_BUSY')) throw new LumenError('key_removal_busy', 409);
      throw error;
    }
  }

  /** The model on the internet that records go to, with the name of its key. */
  private cloudKey() {
    const config = [this.nextConfig(), this.config()].find((item) => item && isCloud(item));
    const secret = config && CLOUD_EMBEDDINGS.find(({ id }) => id === config.provider)?.secret;
    return config && secret ? { config, secret } : undefined;
  }

  private keyRemoved(config: IndexConfig) {
    if (!this.agreed(config)) return;
    endCloudChoice(this.store);
    this.logger?.log('info', 'ai', 'index_stopped', 'No key is saved, so records no longer go to this provider', { provider: config.provider, model: config.model });
  }

  /** The next records without a current vector, as many as fit in one request. */
  private take(config: IndexConfig, collectionId: string | null, after: number, last: number, most: number, chars: number, skip?: (row: CandidateRow) => boolean) {
    const batch: PendingEmbedding[] = [];
    let length = 0;
    // The statement is released before anything is awaited, so edits can proceed.
    for (let from = after; batch.length < most;) {
      const page = this.indexData.candidates(config, collectionId, from, last, most);
      for (const row of page) {
        from = row.position;
        if (skip?.(row)) continue;
        const text = candidateText(row);
        const hash = createHash('sha256').update(text).digest('hex');
        const changed = hash !== row.hash;
        if (batch.length >= most || (changed && length && length + text.length > chars)) return batch;
        if (changed) length += text.length;
        batch.push({ row, hash, ...(changed ? { text } : {}) });
      }
      if (page.length < most) break;
    }
    return batch;
  }

  /** Asks the model for the vectors of one batch and saves them. */
  private async add(config: IndexConfig, batch: PendingEmbedding[], signal: AbortSignal, datasetId?: string, limitMs?: number, asks = false) {
    // The records were read just now: nothing was awaited since.
    const kept = noneErased(this.store);
    const asked = batch.filter((item) => item.text !== undefined);
    const vectors = asked.length ? await this.call(config, asked.map((item) => item.text!), 'record', signal, undefined, datasetId, limitMs, asks, kept, asked.map(({ row }) => row.id)) : [];
    if (signal.aborted) throw new LumenError('embeddings_timeout', 504);
    for (const [index, item] of asked.entries()) item.vector = vectors[index];
    return this.indexData.save(config, batch);
  }

  private settings() {
    const provider = embeddingProvider(this.store.getSetting('embeddings.provider') ?? (this.builtin ? 'builtin' : 'off'));
    const model = provider === 'builtin' ? GEMMA.model : (this.store.getSetting('embeddings.model') ?? '').trim();
    return { provider, model };
  }

  private config({ provider, model } = this.settings()): IndexConfig | undefined {
    if (provider === 'off' || !model) return undefined;
    if (provider === 'builtin') {
      if (!this.builtin?.downloaded || this.store.getSetting('embeddings.builtin.consent') !== 'true') return undefined;
      return { provider, model, endpoint: `builtin:${GEMMA.artifact.digest}:retrieval` };
    }
    if (isCloud({ provider })) return this.choice.agreed({ provider, model }) ? cloudConfig(provider, model) : undefined;
    const local = LOCAL_PROVIDERS.find((item) => item.id === provider)!;
    const base = localBaseURL(this.store, local);
    const baseURL = provider === 'ollama' ? base.replace(/\/v1$/, '') : base;
    const path = provider === 'ollama' ? '/api/embed' : base.endsWith('/v1') ? '/embeddings' : '/v1/embeddings';
    return { provider: provider as EmbeddingConfig['provider'], model, baseURL, endpoint: baseURL + path };
  }

  /** The model whose index is being built. Only one on the internet, after a person confirmed it. */
  private nextConfig() {
    const next = this.choice.next(this.settings());
    return next && cloudConfig(next.provider, next.model);
  }

  /** The models that get the text of records: the index in use, and the one being built beside it. */
  readers(): { provider: string; model: string }[] {
    return [this.config(), this.nextConfig()].flatMap((config) => config && !passedOn(config) ? [{ provider: config.provider, model: config.model }] : []);
  }

  /** Puts the next index in use once every record has joined it. */
  private finish() {
    const config = this.nextConfig();
    if (!config) return;
    const { indexed, total } = this.indexData.counts(config);
    if (total && !indexed) return;
    if (!this.choice.finish(this.settings())) return;
    this.logger?.log('info', 'ai', 'index_switched', 'The finished index is in use', { provider: config.provider, model: config.model, count: indexed });
    this.keeper.wake();
  }

  private error(config: IndexConfig) {
    const failure = this.failures.get(configKey(config));
    // Where the model runs does not change by waiting, so this one stays until the model has answered again.
    return failure && (failure.code === PASSED_ON || failure.retryAt > Date.now()) ? failure.code : undefined;
  }

  status(): IndexStatus {
    const settings = this.settings();
    const next = this.nextConfig();
    return {
      ...this.progress(settings, this.config(settings), this.keeper),
      ...(next ? { next: this.progress({ provider: next.provider, model: next.model }, next, this.builder) } : {}),
    };
  }

  private progress(settings: Pick<IndexStatus, 'provider' | 'model'>, config: IndexConfig | undefined, keeper: IndexKeeper): Omit<IndexStatus, 'next'> {
    const { indexed: ready, total } = this.indexData.counts(config);
    const status = { ...settings, ready, total };
    if (settings.provider === 'off') return { ...status, state: 'off' };
    if (!config) return { ...status, state: 'unavailable', reason: missing(settings.provider) };
    if (passedOn(config)) return { ...status, state: 'unavailable', reason: PASSED_ON };
    const key = configKey(config);
    if (this.busy === key) return { ...status, state: 'indexing' };
    const pause = ready < total ? keeper.pause(key) : undefined;
    if (pause) return { ...status, state: 'unavailable', reason: pause.code, retryAt: pause.retryAt };
    const error = this.error(config);
    if (error) return { ...status, state: 'unavailable', reason: error };
    if (ready >= total) return { ...status, state: 'ready' };
    if (!isCloud(config) && (this.questions || this.answering())) return { ...status, state: 'waiting', reason: 'embeddings_waiting' };
    if (keeper.active(key)) return { ...status, state: 'indexing' };
    return { ...status, state: 'waiting', ...(this.unattended(config) ? {} : { reason: 'embeddings_elsewhere' }) };
  }

  /** Works for a short while on request, before the background work goes on with the rest. */
  async index(collectionId: string | null, signal?: AbortSignal) {
    if (this.busy) throw new LumenError('embeddings_busy', 409);
    const settings = this.settings();
    const next = this.nextConfig();
    if (settings.provider === 'off' && !next) throw new LumenError('embeddings_off');
    const config = next ?? this.config(settings);
    const keeper = next ? this.builder : this.keeper;
    if (!config) throw new LumenError(missing(settings.provider));
    if (passedOn(config)) throw new LumenError(PASSED_ON, 409);
    if (collectionId !== null) this.store.getCollection(collectionId);
    if (elsewhere(config)) this.store.setSetting(INDEX_ENDED, null);
    const key = this.busy = configKey(config);
    // Off, another model or another address may be saved while a request runs. Then no other one follows.
    const wanted = () => {
      if (this.closed) return true;
      const now = next ? this.nextConfig() : this.config();
      return now !== undefined && configKey(now) === key;
    };
    let indexed = 0;
    let skipped = 0;
    let counts: ReturnType<EmbeddingIndex['counts']> | undefined;
    try {
      await keeper.giveWay();
      counts = this.indexData.counts(config, collectionId);
      const stop = AbortSignal.timeout(INDEX_TIMEOUT_MS);
      const combined = signal ? AbortSignal.any([stop, signal]) : stop;
      let candidates = 0;
      let after = 0;
      while (candidates < INDEX_LIMIT) {
        const batch = this.take(config, collectionId, after, counts.last, Math.min(BATCH_SIZE, INDEX_LIMIT - candidates), BATCH_CHARS);
        if (!batch.length) break;
        if (combined.aborted) throw new LumenError('embeddings_timeout', 504);
        if (!wanted()) break;
        const saved = await this.add(config, batch, combined, collectionId ?? undefined, undefined, true);
        indexed += saved.indexed;
        skipped += saved.skipped;
        candidates += batch.length;
        after = batch.at(-1)!.row.position;
      }
      skipped += Math.min(counts.indexed, INDEX_LIMIT - candidates);
      if (skipped) this.logger?.log('info', 'ai', 'cache_hit', 'Reused indexed embeddings', {
        provider: config.provider, model: config.model, count: skipped,
      });
      return { indexed, skipped, total: counts.total, ...(wanted() ? {} : { stopped: true }) };
    } catch (error) {
      // Without a key the agreement ends too, but the person who pressed the button is told why.
      if (counts && !wanted() && !(error instanceof LumenError && error.code === 'key_missing')) return { indexed, skipped, total: counts.total, stopped: true };
      // Completed batches remain usable if a later batch fails.
      if (counts && !signal?.aborted && (indexed || skipped) && error instanceof LumenError) return { indexed, skipped, total: counts.total };
      throw error;
    } finally {
      this.busy = undefined;
      this.keeper.wake();
      this.builder.wake();
      if (next) this.finishWhole(next);
    }
  }

  private finishWhole(config: IndexConfig) {
    const { indexed, total } = this.indexData.counts(config);
    if (indexed >= total) this.finish();
  }

  /** The models on the internet, with what each would get and cost now. Nothing is sent for this. */
  async offers(): Promise<CloudOffer[]> {
    return Promise.all(CLOUD_EMBEDDINGS.map(async ({ id, label, company, secret, host, terms, models }) => ({
      provider: id, label, company, host, terms, key: await this.access?.has(secret).catch(() => false) ?? false,
      models: models.map((model) => {
        let records = 0;
        let tokens = 0;
        const config = cloudConfig(id, model.id)!;
        for (let after = 0; ;) {
          const page = this.take(config, null, after, Number.MAX_SAFE_INTEGER, 500, Number.MAX_SAFE_INTEGER);
          for (const { text } of page) {
            if (text === undefined) continue;
            records += 1;
            tokens += outgoingTokens(text, model);
          }
          if (page.length < 500) break;
          after = page.at(-1)!.row.position;
        }
        return { id: model.id, name: model.name, price: model.price, records, tokens, costUsd: cloudCost(model, tokens) };
      }),
    })));
  }

  /** Starts to build the index of a model on the internet. `consent` says that a person confirmed what goes there. */
  async chooseCloud(wanted: { provider?: unknown; model?: unknown; consent?: unknown }) {
    const provider = CLOUD_EMBEDDINGS.find((item) => item.id === wanted.provider);
    if (!provider) throw new LumenError('unknown_provider');
    if (wanted.consent === true && !await this.access?.has(provider.secret)) throw new LumenError('key_missing');
    this.choice.choose(this.settings(), wanted);
    this.failures.clear();
    // The system may ask for the saved key now, while the person is here. The index goes on once it is read.
    if (this.nextConfig()) void this.access?.key(provider.secret, 'person').then(() => { this.failures.clear(); this.builder.wake(); }, () => {});
    this.builder.wake();
    return this.status();
  }

  /** Stops building this index, also when it was finished and put in use just before. What it has stays for another time. */
  stopCloud(provider: string | null, model: string | null) {
    if (!provider || !model) throw new LumenError('invalid_request');
    this.choice.stop(this.settings(), { provider, model });
    this.keeper.wake();
    return this.status();
  }

  related(id: string, value: string | null) {
    const limit = value && /^\d+$/.test(value) ? Math.max(1, Math.min(Number(value), 20)) : 8;
    this.store.getRecord(id);
    const settings = this.settings();
    const config = this.config(settings);
    const vector = config && this.indexData.vector(config, id);
    const embeddings = vector ? 'ready'
      : settings.provider === 'off' ? 'off'
      : !config || this.error(config) ? 'unavailable'
      : 'stale';
    const related: { record: LinkedRecord; score: number; via: 'link' | 'embedding' | 'text' }[] = [];
    const excluded = new Set([id]);
    for (const other of this.store.links.neighbours([id], limit)) {
      const record = this.store.links.describe(other);
      if (!record) continue;
      related.push({ record, score: 1, via: 'link' });
      excluded.add(other);
    }
    const remaining = limit - related.length;
    if (remaining > 0) {
      const via = config && vector ? 'embedding' : 'text';
      const matches = config && vector
        ? this.indexData.alike(config, id, remaining, excluded)
        : this.indexData.lexical(id, remaining, excluded);
      for (const match of matches) {
        if (match.score < CLOSE[via]) break;
        const record = this.store.links.describe(match.id);
        if (record) related.push({ record, score: match.score, via });
      }
    }
    return { related, embeddings };
  }

  /** Records closest in meaning to one that is indexed as it is now. Nothing is embedded for this. */
  near(id: string, limit: number) {
    const config = this.config();
    return config ? this.indexData.alike(config, id, limit, new Set([id])).map((match) => match.id) : [];
  }

  /**
   * Ask ranks records in its collection and then follows their links across collections. The result is empty when only
   * words can be used. `missed` is told when the model gave no answer, and `searched` every time which search it was.
   * `still` throws once the question is not to be answered any more. It is not sent for the search then either.
   */
  async rankQuestion(question: string, collectionId: string | null, limit: number, signal?: AbortSignal, threadId?: string, missed?: () => void, searched?: (search: QuestionSearch) => void, still?: () => void, reads?: () => void) {
    const settings = this.settings();
    const config = this.config(settings);
    const { indexed: ready, total } = this.indexData.counts(config, collectionId);
    const words = (reason: string) => { searched?.({ used: 'words', ready, total, reason }); return []; };
    if (!config) return words(settings.provider === 'off' ? 'embeddings_off' : missing(settings.provider));
    if (passedOn(config)) return words(PASSED_ON);
    if (!ready) return words('embeddings_not_ready');
    if (this.missed?.key === configKey(config) && this.missed.retryAt > Date.now()) return words(this.missed.code);
    this.questions += 1;
    try {
      // The model reads one request at a time, and the records can wait.
      if (!isCloud(config)) await this.keeper.giveWay();
      signal?.throwIfAborted();
      reads?.();
      const [vector] = await this.call(config, [question], 'query', signal, threadId, collectionId ?? undefined, QUESTION_MS, true, still);
      this.missed = undefined;
      const ids = this.indexData.similar(config, vector!, limit, new Set(), collectionId).map(({ id }) => id);
      searched?.({ used: 'meaning', ready, total });
      return ids;
    } catch (error) {
      if (signal?.aborted) throw error;
      // Nothing is wrong with the search then, so the next question uses it again.
      still?.();
      // Search was switched off or is set up differently since. The next question goes by that.
      if (!isCloud(config) && !this.agreed(config)) return words(this.settings().provider === 'off' ? 'embeddings_off' : 'embeddings_not_ready');
      const code = error instanceof LumenError ? error.code : 'embeddings_unavailable';
      this.missed = { key: configKey(config), code, retryAt: Date.now() + FAILURE_BACKOFF_MS };
      missed?.();
      this.logger?.log('warn', 'ai', 'ask', 'Could not rank records for Ask', {
        provider: config.provider, model: config.model, errorCode: code,
      });
      return words(code);
    } finally {
      this.questions -= 1;
    }
  }

  /**
   * `asks` says that a person is waiting, so the system may ask for the key. `kept` throws once the texts are not to be sent any more.
   * Records and questions come here as they are, and no key in them goes to a model elsewhere.
   */
  private async call(config: IndexConfig, texts: string[], purpose: EmbeddingPurpose, signal?: AbortSignal, threadId?: string, datasetId?: string, limitMs?: number, asks = false, kept?: () => void, records: readonly string[] = []) {
    const input = here(config) ? texts : texts.map(redactPieces);
    const place = placeOf(this.store, config.provider, config.model, !isCloud(config));
    const started = performance.now();
    let errorCode: string | null = null;
    let tokens: number | undefined;
    let ended = false;
    let givenUp = false;
    const tell = (code: string | null) => {
      const ms = Math.round(performance.now() - started);
      const charge = this.report(config, input.length, ms, code, tokens, threadId, datasetId);
      if (charge) noteStep(this.store, { task: 'index', provider: config.provider, model: config.model, place, records, ms, costUsd: charge.costUsd, failed: code !== null }, this.logger);
    };
    const still = () => { try { kept?.(); } catch (error) { givenUp = true; throw error; } };
    const used = (count: number) => {
      tokens = count;
      if (isCloud(config) && !ended) this.underway.add(tell);
    };
    try {
      const vectors = config.provider === 'builtin'
        ? await this.builtin!.embed(input, purpose, signal, used)
        : isCloud(config) ? await embedCloud(config, input, purpose, this.access, () => {
          if (!this.agreed(config)) throw new LumenError('embeddings_consent_required', 409);
          still();
        }, signal, used, limitMs ?? RECORDS_MS, asks ? 'person' : 'background')
        : await embed(config, /embeddinggemma-2/i.test(config.model) ? input.map((text) => gemmaInput(text, purpose)) : input, this.fetcher, signal, used, limitMs, () => {
          // Off, another model or another address was saved while Ollama was asked where the model runs.
          if (!this.agreed(config)) { givenUp = true; throw new LumenError('embeddings_waiting', 409); }
          still();
        }, this.here, !asks);
      this.failures.delete(configKey(config));
      if (this.missed?.key === configKey(config)) this.missed = undefined;
      if (purpose === 'query') this.keeper.resume();
      return vectors;
    } catch (error) {
      const cause = signal?.aborted && signal.reason instanceof LumenError ? signal.reason : error;
      errorCode = cause instanceof LumenError ? cause.code : 'embeddings_unavailable';
      // It only had to wait for the answer being written, so nothing is wrong with the model.
      if (errorCode === 'embeddings_timeout' && purpose === 'record' && !isCloud(config) && this.answering()) {
        errorCode = 'embeddings_waiting';
        throw new LumenError(errorCode, 504);
      }
      if (errorCode === 'key_missing') this.keyRemoved(config);
      // The model did nothing wrong, and the next request leaves a deleted record out.
      if (!signal?.aborted && !givenUp) this.failures.set(configKey(config), { code: errorCode, retryAt: Date.now() + FAILURE_BACKOFF_MS });
      throw error;
    } finally {
      ended = true;
      this.underway.delete(tell);
      // Records that gave way come again, so nothing failed. A provider may still count what already left.
      const gaveWay = errorCode === 'embeddings_waiting';
      if (!this.closed && (!gaveWay || (isCloud(config) && tokens !== undefined))) tell(gaveWay ? 'cancelled' : errorCode);
    }
  }

  private agreed(config: IndexConfig) {
    const key = configKey(config);
    return [this.config(), this.nextConfig()].some((item) => item && configKey(item) === key);
  }

  private report(config: IndexConfig, count: number, durationMs: number, errorCode: string | null, tokens?: number, threadId?: string, datasetId?: string) {
    // Nothing left this computer, so there is nothing to count.
    const charge = !isCloud(config) || tokens !== undefined ? this.usage?.record('embed', config.provider, config.model, { inputTokens: tokens, outputTokens: 0 }, threadId,
      { datasetId }, { durationMs, errorCode: errorCode ?? undefined }) : undefined;
    this.logger?.log(errorCode ? 'warn' : 'info', 'ai', 'embed', errorCode ? 'Embedding failed' : 'Embedding completed', {
      provider: config.provider, model: config.model, count, latencyMs: durationMs, errorCode,
    });
    return charge;
  }
}

/** Whether its texts stay on this computer. A server here can also pass them on, which the name of its model says. */
const here = (config: IndexConfig) => config.provider === 'builtin' || (!isCloud(config) && isLoopbackBaseURL(config.baseURL) && isSafeLocalModelId(config.model));
const itemOf = ({ id, recordVersion, collectionVersion }: CandidateRow) => `${id}:${recordVersion}:${collectionVersion}`;
const missing = (provider: string) => provider === 'builtin' ? 'embeddings_download_required'
  : isCloud({ provider }) ? 'embeddings_consent_required' : 'embeddings_model_required';
const configKey = ({ model, endpoint }: IndexConfig) => JSON.stringify([model, endpoint]);
