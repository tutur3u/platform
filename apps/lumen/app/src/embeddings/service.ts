import { createHash } from 'node:crypto';
import type { LinkedRecord } from '../db/links';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import type { Logger } from '../logs/logger';
import type { UsageStore } from '../usage/service';
import type { Fetch } from '../net/pinned-fetch';
import type { BuiltinEmbeddings } from './builtin';
import { GEMMA, gemmaInput, type EmbeddingPurpose } from './gemma-config';
import { embeddingProvider } from './config';
import { candidateText, EmbeddingIndex, type PendingEmbedding } from './index';
import { embed, type EmbeddingConfig } from './provider';

type IndexConfig = EmbeddingConfig | { provider: 'builtin'; model: string; endpoint: string };

const INDEX_LIMIT = 2_000;
const BATCH_SIZE = 16;
const BATCH_CHARS = 64_000;
const INDEX_TIMEOUT_MS = 45_000;
const FAILURE_BACKOFF_MS = 30_000;

export class EmbeddingService {
  private busy = false;
  private failure?: { key: string; code: string; retryAt: number };
  private readonly indexData: EmbeddingIndex;

  constructor(
    private readonly store: Store,
    private readonly fetcher?: Fetch,
    private readonly logger?: Logger,
    private readonly builtin?: BuiltinEmbeddings,
    private readonly usage?: UsageStore
  ) {
    this.indexData = new EmbeddingIndex(store.db);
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
    const local = LOCAL_PROVIDERS.find((item) => item.id === provider)!;
    const base = localBaseURL(this.store, local);
    const baseURL = provider === 'ollama' ? base.replace(/\/v1$/, '') : base;
    const path = provider === 'ollama' ? '/api/embed' : base.endsWith('/v1') ? '/embeddings' : '/v1/embeddings';
    return { provider, model, baseURL, endpoint: baseURL + path };
  }

  private error(config: IndexConfig) {
    const failure = this.failure;
    return failure?.key === configKey(config) && failure.retryAt > Date.now() ? failure.code : undefined;
  }

  status() {
    const settings = this.settings();
    const config = this.config(settings);
    const { indexed, total } = this.indexData.counts(config);
    if (settings.provider === 'off') return { ...settings, state: 'off', indexed, total } as const;
    const error = config ? this.error(config) : settings.provider === 'builtin'
      ? 'embeddings_download_required' : 'embeddings_model_required';
    const state = this.busy ? 'indexing' : error ? 'unavailable' : 'ready';
    return { ...settings, state, indexed, total, ...(error ? { error } : {}) };
  }

  async index(collectionId: string | null, signal?: AbortSignal) {
    if (this.busy) throw new LumenError('embeddings_busy', 409);
    if (this.settings().provider === 'off') throw new LumenError('embeddings_off');
    const config = this.config();
    if (!config) throw new LumenError(this.settings().provider === 'builtin'
      ? 'embeddings_download_required' : 'embeddings_model_required');
    if (collectionId !== null) this.store.getCollection(collectionId);
    const counts = this.indexData.counts(config, collectionId);
    const stop = AbortSignal.timeout(INDEX_TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([stop, signal]) : stop;
    let indexed = 0;
    let skipped = 0;
    let candidates = 0;
    this.busy = true;
    try {
      let batch: PendingEmbedding[] = [];
      let inputs: string[] = [];
      let chars = 0;
      const flush = async () => {
        if (combined.aborted) throw new LumenError('embeddings_timeout', 504);
        const vectors = inputs.length ? await this.call(config, inputs, 'record', combined, undefined, collectionId ?? undefined) : [];
        let position = 0;
        for (const item of batch) {
          if (item.row.hash !== item.hash) item.vector = vectors[position++];
        }
        const saved = this.indexData.save(config, batch);
        indexed += saved.indexed;
        skipped += saved.skipped;
        batch = [];
        inputs = [];
        chars = 0;
      };
      let after = 0;
      while (candidates < INDEX_LIMIT) {
        // Release the SQLite statement before awaiting fetch so edits can proceed.
        const page = this.indexData.candidates(config, collectionId, after, counts.last, Math.min(BATCH_SIZE, INDEX_LIMIT - candidates));
        if (!page.length) break;
        for (const row of page) {
          const text = candidateText(row);
          const hash = createHash('sha256').update(text).digest('hex');
          if (batch.length >= BATCH_SIZE || (inputs.length && chars + text.length > BATCH_CHARS)) await flush();
          batch.push({ row, hash });
          if (hash !== row.hash) {
            inputs.push(text);
            chars += text.length;
          }
          after = row.position;
          candidates += 1;
        }
      }
      if (batch.length) await flush();
      skipped += Math.min(counts.indexed, INDEX_LIMIT - candidates);
      if (skipped) this.logger?.log('info', 'ai', 'cache_hit', 'Reused indexed embeddings', {
        provider: config.provider, model: config.model, count: skipped,
      });
      return { indexed, skipped, total: counts.total };
    } catch (error) {
      // Completed batches remain usable if a later batch fails.
      if (!signal?.aborted && (indexed || skipped) && error instanceof LumenError) return { indexed, skipped, total: counts.total };
      throw error;
    } finally {
      this.busy = false;
    }
  }

  related(id: string, value: string | null) {
    const limit = value && /^\d+$/.test(value) ? Math.max(1, Math.min(Number(value), 20)) : 8;
    const source = this.store.getRecord(id);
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
        ? this.indexData.similar(config, vector, remaining, excluded)
        : this.indexData.lexical(source.data, remaining, excluded);
      for (const match of matches) {
        const record = this.store.links.describe(match.id);
        if (record) related.push({ record, score: match.score, via });
      }
    }
    return { related, embeddings };
  }

  /** Ask ranks records in its collection and then follows their links across collections. */
  async rankQuestion(question: string, collectionId: string, limit: number, signal?: AbortSignal, threadId?: string) {
    const config = this.config();
    if (!config || this.error(config) || !this.indexData.counts(config, collectionId).indexed) return [];
    try {
      const [vector] = await this.call(config, [question], 'query', signal, threadId, collectionId);
      return this.indexData.similar(config, vector!, limit, new Set(), collectionId).map(({ id }) => id);
    } catch (error) {
      if (signal?.aborted) throw error;
      this.logger?.log('warn', 'ai', 'ask', 'Could not rank records for Ask', {
        provider: config.provider, model: config.model, errorCode: error instanceof LumenError ? error.code : 'embeddings_unavailable',
      });
      return [];
    }
  }

  private async call(config: IndexConfig, input: string[], purpose: EmbeddingPurpose, signal?: AbortSignal, threadId?: string, datasetId?: string) {
    const started = performance.now();
    let errorCode: string | null = null;
    let tokens: number | undefined;
    const used = (count: number) => { tokens = count; };
    try {
      const vectors = config.provider === 'builtin'
        ? await this.builtin!.embed(input, purpose, signal, used)
        : await embed(config, /embeddinggemma-2/i.test(config.model) ? input.map((text) => gemmaInput(text, purpose)) : input, this.fetcher, signal, used);
      if (this.failure?.key === configKey(config)) this.failure = undefined;
      return vectors;
    } catch (error) {
      errorCode = error instanceof LumenError ? error.code : 'embeddings_unavailable';
      if (!signal?.aborted) this.failure = { key: configKey(config), code: errorCode, retryAt: Date.now() + FAILURE_BACKOFF_MS };
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - started);
      this.usage?.record('embed', config.provider, config.model, { inputTokens: tokens, outputTokens: 0 }, threadId,
        { datasetId }, { durationMs, errorCode: errorCode ?? undefined });
      this.logger?.log(errorCode ? 'warn' : 'info', 'ai', 'embed', errorCode ? 'Embedding failed' : 'Embedding completed', {
        provider: config.provider,
        model: config.model,
        count: input.length,
        latencyMs: durationMs,
        errorCode,
      });
    }
  }
}

const configKey = ({ model, endpoint }: IndexConfig) => JSON.stringify([model, endpoint]);
