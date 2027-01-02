import { z } from 'zod';
import { LumenError } from '../errors';
import { localFetch, type LocalReply } from '../llm/local-fetch';
import { refuseLmStudio } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';
import { isLoopbackBaseURL } from './catalog';
import type { LmStudioCommand } from './lms-command';
import { memoryNeeded } from './memory-fit';
import type { MemoryGuard } from './memory-guard';
import { DEFAULT_CONTEXT, type LoadSettings } from './model-options';
import { contextFor } from './run-defaults';

const LIST_MS = 5_000;
const LOAD_MS = 10 * 60_000;
/** Failures that a shorter context may avoid. */
const MEMORY = new Set(['local_guard', 'local_memory', 'local_memory_likely']);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/);
const size = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const listed = z.object({ models: z.array(z.object({
  key: z.string().max(200), type: z.string().max(40), format: z.string().max(40).nullish(),
  size_bytes: size.nullish(), max_context_length: size.nullish(),
  capabilities: z.object({ reasoning: z.object({ allowed_options: z.array(z.string().max(40)).max(20), default: z.string().max(40).nullish() }).nullish() }).nullish(),
  loaded_instances: z.array(z.object({ id, config: z.object({ context_length: size.nullish() }).nullish() })).max(64).nullish(),
})).max(2_000) });

export interface LmStudioModel {
  key: string;
  type: string;
  format?: string;
  sizeBytes?: number;
  maxContext?: number;
  reasoning: string[];
  reasoningDefault?: string;
  loaded: { id: string; context?: number }[];
}

/** The models LM Studio has on disk and in memory, through its own API, and loading them. */
export class LmStudio {
  /** One load per model at a time: a second question waits for the first one's load. */
  private readonly loading = new Map<string, Promise<LmStudioModel>>();

  constructor(private readonly fetcher?: Fetch, private readonly command?: LmStudioCommand, private readonly free?: () => Promise<number | undefined>,
    private readonly guard?: MemoryGuard) {}

  private send(baseURL: string, path: string, signal: AbortSignal, body?: object) {
    const reply: LocalReply = {};
    return localFetch(baseURL, this.fetcher, reply)(new URL(baseURL).origin + path, {
      signal, ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }).then((response) => ({ response, cause: reply.cause }));
  }

  /** Whether loading here can also set GPU offload and idle time. */
  controls(baseURL: string) {
    return isLoopbackBaseURL(baseURL) && Boolean(this.command?.available());
  }

  /** Undefined when this is an older LM Studio, or another server with its address. */
  async models(baseURL: string, signal?: AbortSignal): Promise<LmStudioModel[] | undefined> {
    const limit = AbortSignal.any([AbortSignal.timeout(LIST_MS), ...(signal ? [signal] : [])]);
    try {
      const { response } = await this.send(baseURL, '/api/v1/models', limit);
      if (!response.ok) return;
      const parsed = listed.safeParse(await response.json());
      return parsed.success ? parsed.data.models.map((model) => ({
        key: model.key, type: model.type, reasoning: model.capabilities?.reasoning?.allowed_options ?? [],
        ...(model.capabilities?.reasoning?.default ? { reasoningDefault: model.capabilities.reasoning.default } : {}),
        ...(model.format ? { format: model.format } : {}), ...(model.size_bytes ? { sizeBytes: model.size_bytes } : {}),
        ...(model.max_context_length ? { maxContext: model.max_context_length } : {}),
        loaded: (model.loaded_instances ?? []).map((instance) => ({ id: instance.id,
          ...(instance.config?.context_length ? { context: instance.config.context_length } : {}) })),
      })) : undefined;
    } catch {
      signal?.throwIfAborted();
      return;
    }
  }

  async find(baseURL: string, model: string, signal?: AbortSignal) {
    const models = await this.models(baseURL, signal);
    if (!models) return;
    const found = findModel(models, model);
    // LM Studio would answer with whichever model is loaded, without a word about it.
    if (!found) throw new LumenError('local_model_not_found', 409);
    return found;
  }

  /**
   * Makes sure the model is in memory with a context length that suits Lumen. LM Studio's own
   * load on demand uses 8,192 tokens unless changed, too few for a question over many notes.
   * `anyway` skips the memory check once. Only a person's own click sets it.
   */
  async ready(baseURL: string, model: string, saved: LoadSettings, signal: AbortSignal, anyway = false): Promise<LmStudioModel | undefined> {
    refuseLmStudio();
    const found = await this.find(baseURL, model, signal);
    // Refused before loading: it would take memory and then fail.
    if (found?.type === 'embedding') throw new LumenError('local_model_purpose', 409);
    if (!found || found.loaded.length || !isLoopbackBaseURL(baseURL)) return found;
    let load = this.loading.get(found.key);
    if (!load) {
      // Not tied to one question: cancelling it should not undo a load another one waits for.
      load = this.loadBest(baseURL, found, saved, AbortSignal.timeout(LOAD_MS), anyway).finally(() => this.loading.delete(found.key));
      load.catch(() => {});
      this.loading.set(found.key, load);
    }
    const gone = Promise.withResolvers<never>();
    const stop = () => gone.reject(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await Promise.race([load, gone.promise]);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  private async loadBest(baseURL: string, model: LmStudioModel, saved: LoadSettings, signal: AbortSignal, anyway = false) {
    const most = model.maxContext ?? DEFAULT_CONTEXT;
    const first = Math.min(contextFor(model.key, saved), most);
    // With too little memory, a shorter context still answers. Lumen then sends fewer notes.
    const lengths = [...new Set([first, 16_384, 8_192].filter((length) => length <= first))];
    for (const [index, contextLength] of lengths.entries()) {
      try {
        // Lumen's own long context gives way before other apps have to. One that a person chose does not.
        if (!anyway) await this.allow(baseURL, model, { ...saved, contextLength }, signal, saved.contextLength === undefined && index < lengths.length - 1);
        return await this.load(baseURL, model.key, { ...saved, contextLength }, signal);
      } catch (failure) {
        const error = await this.explain(failure, model, contextLength);
        if (!(error instanceof LumenError) || !MEMORY.has(error.code) || index === lengths.length - 1) throw error;
      }
    }
    throw new LumenError('local_load_failed', 502);
  }

  /** LM Studio's server often says only that loading failed. Too little free memory is then the likely cause, if the figures agree. */
  private async explain(error: unknown, model: LmStudioModel, context: number) {
    if (!(error instanceof LumenError) || error.code !== 'local_load_failed' || !model.sizeBytes) return error;
    const free = await this.free?.().catch(() => undefined);
    return free !== undefined && memoryNeeded({ sizeBytes: model.sizeBytes }, context) > free ? new LumenError('local_memory_likely', 502) : error;
  }

  private async allow(baseURL: string, { key, sizeBytes, type }: LmStudioModel, settings: LoadSettings & { contextLength: number }, signal: AbortSignal, easily = false) {
    await this.guard?.allow(baseURL, { model: key, sizeBytes, kind: type === 'embedding' ? 'embedding' : 'chat', context: settings.contextLength,
      estimate: () => this.estimate(key, settings, signal) }, easily);
    signal.throwIfAborted();
  }

  private async load(baseURL: string, key: string, settings: LoadSettings, signal: AbortSignal): Promise<LmStudioModel> {
    // The checks before it take a while.
    refuseLmStudio();
    if (this.controls(baseURL)) await this.command!.load(key, settings, signal);
    else {
      const { response, cause } = await this.send(baseURL, '/api/v1/models/load', signal,
        { model: key, ...(settings.contextLength ? { context_length: settings.contextLength } : {}) })
        .catch(() => { signal.throwIfAborted(); throw new LumenError('local_runtime_unavailable', 502); });
      if (!response.ok) throw new LumenError(cause ?? 'local_load_failed', 502);
    }
    const loaded = await this.find(baseURL, key, signal);
    if (!loaded?.loaded.length) throw new LumenError('local_load_failed', 502);
    return loaded;
  }

  async unload(baseURL: string, model: Pick<LmStudioModel, 'loaded'>, signal: AbortSignal) {
    for (const instance of model.loaded) {
      const { response } = await this.send(baseURL, '/api/v1/models/unload', signal, { instance_id: instance.id });
      if (!response.ok) throw new LumenError('local_model_request_failed', 502);
    }
  }

  /**
   * Loads the model again with new settings. If that fails, the model goes back to the
   * settings that last worked, and the failure is reported.
   */
  async reload(baseURL: string, model: string, next: LoadSettings, last: LoadSettings, signal: AbortSignal) {
    refuseLmStudio();
    const found = await this.find(baseURL, model, signal);
    if (!found) throw new LumenError('local_settings_unsupported', 409);
    const before = found.loaded[0]?.context;
    // Two copies of a large model do not fit in memory side by side.
    await this.unload(baseURL, found, signal);
    const contextLength = Math.min(contextFor(found.key, next), found.maxContext ?? Number.MAX_SAFE_INTEGER);
    try {
      if (next.contextLength) await this.allow(baseURL, found, { ...next, contextLength }, signal);
      return await (next.contextLength ? this.load(baseURL, found.key, { ...next, contextLength }, signal) : this.loadBest(baseURL, found, next, signal));
    } catch (error) {
      if (found.loaded.length) {
        await this.load(baseURL, found.key, { ...last, ...(before ? { contextLength: before } : {}) }, AbortSignal.timeout(LOAD_MS)).catch(() => {});
      }
      throw error;
    }
  }

  estimate(model: string, settings: LoadSettings, signal: AbortSignal) {
    return this.command?.available() ? this.command.estimate(model, settings, signal).catch(() => undefined) : Promise.resolve(undefined);
  }
}

export function findModel(models: readonly LmStudioModel[], model: string) {
  const wanted = model.toLowerCase();
  const base = wanted.replace(/@[^/]*$/, '');
  return models.find((item) => item.key.toLowerCase() === wanted || item.loaded.some((instance) => instance.id.toLowerCase() === wanted))
    ?? models.find((item) => item.key.toLowerCase() === base)
    // The key gains or loses its publisher when a second build of the same model is installed.
    ?? only(models.filter((item) => item.key.toLowerCase().endsWith(`/${base}`) || base.endsWith(`/${item.key.toLowerCase()}`)));
}

const only = <T>(items: T[]) => items.length === 1 ? items[0] : undefined;
