import { z } from 'zod';
import { LumenError } from '../errors';
import { localFetch } from '../llm/local-fetch';
import type { Fetch } from '../net/pinned-fetch';
import { SHORT_CONTEXT } from './memory-fit';
import type { MemoryGuard } from './memory-guard';
import type { LoadSettings } from './model-options';
import { loadOllama, ollamaLoaded, sameOllama } from './ollama-context';
import { contextFor } from './run-defaults';

const LIST_MS = 1_500;
const LOAD_MS = 10 * 60_000;
const MEMORY = new Set(['local_guard', 'local_memory', 'local_memory_likely']);
const stored = z.object({ models: z.array(z.object({ name: z.string().max(200), size: z.number().int().nonnegative().optional() })).max(2_000) });

/**
 * Decides the one context length every part of Lumen asks Ollama for. Ollama loads a model again whenever a request
 * names another length, and its own default can be far larger than a computer has memory for.
 */
export class OllamaRun {
  /** What Lumen asked for and what Ollama gave, for the models Lumen itself loaded. */
  private readonly ours = new Map<string, { asked: number; got: number }>();
  private readonly loading = new Map<string, Promise<number>>();

  constructor(private readonly fetcher?: Fetch, private readonly guard?: MemoryGuard) {}

  /** The model as it is in memory now. */
  async loaded(baseURL: string, model: string, signal?: AbortSignal) {
    return (await ollamaLoaded(baseURL, this.fetcher, signal))?.find((item) => sameOllama(item.name, model));
  }

  /** Whether Lumen loaded this model with this length. How long any other model stays in memory is not Lumen's to change. */
  owns(baseURL: string, model: string, length: number) {
    return this.ours.get(JSON.stringify([baseURL, model]))?.got === length;
  }

  /**
   * The length to send with a request, after loading the model when needed. A model that another app loaded keeps its
   * length, because loading it again would take it from that app. `again` is a person's click that says otherwise,
   * and `anyway` one that skips the memory check once.
   */
  async ready(baseURL: string, model: string, saved: LoadSettings, signal: AbortSignal, { again = false, anyway = false } = {}): Promise<number> {
    const wanted = contextFor(model, saved);
    const loaded = await ollamaLoaded(baseURL, this.fetcher, signal);
    if (!loaded) return wanted;
    const key = JSON.stringify([baseURL, model]);
    const now = loaded.find((item) => sameOllama(item.name, model));
    if (now) {
      const length = now.context_length;
      if (!length) return wanted;
      const mine = this.ours.get(key);
      const settled = length === wanted || (mine?.got === length && mine.asked === wanted);
      if (settled || (mine?.got !== length && !again)) return length;
    }
    let load = this.loading.get(key);
    if (!load) {
      // Not tied to one question: cancelling it should not undo a load another one waits for.
      load = this.load(baseURL, model, wanted, saved.contextLength !== undefined, anyway || Boolean(now), AbortSignal.timeout(LOAD_MS))
        .then((got) => { this.ours.set(key, { asked: wanted, got }); return got; })
        // Loading it again failed, so it goes back to how it was.
        .catch(async (error) => {
          if (now?.context_length) await loadOllama(baseURL, model, now.context_length, AbortSignal.timeout(LOAD_MS), this.fetcher).catch(() => {});
          throw error;
        })
        .finally(() => this.loading.delete(key));
      load.catch(() => {});
      this.loading.set(key, load);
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

  private async load(baseURL: string, model: string, wanted: number, chosen: boolean, unchecked: boolean, signal: AbortSignal) {
    const sizeBytes = !unchecked && this.guard?.on(baseURL) ? await this.size(baseURL, model, signal) : undefined;
    // With too little memory a shorter context still answers. One that a person chose does not give way to other apps.
    const lengths = [...new Set([wanted, 16_384, SHORT_CONTEXT].filter((length) => length <= wanted))];
    for (const [index, context] of lengths.entries()) {
      const last = index === lengths.length - 1;
      try {
        if (sizeBytes) await this.guard!.allow(baseURL, { model, sizeBytes, context }, !chosen && !last);
        await loadOllama(baseURL, model, context, signal, this.fetcher);
        // Ollama uses less when the model itself cannot hold that much.
        return (await ollamaLoaded(baseURL, this.fetcher, signal))?.find((item) => sameOllama(item.name, model))?.context_length ?? context;
      } catch (error) {
        if (last || !(error instanceof LumenError) || !MEMORY.has(error.code)) throw error;
      }
    }
    throw new LumenError('local_load_failed', 502);
  }

  /** How large the file of a model is, when Ollama says so. */
  async size(baseURL: string, model: string, signal: AbortSignal) {
    try {
      const response = await localFetch(baseURL, this.fetcher)(`${new URL(baseURL).origin}/api/tags`, { signal: AbortSignal.any([signal, AbortSignal.timeout(LIST_MS)]) });
      const found = stored.safeParse(await response.json());
      return found.success ? found.data.models.find((item) => sameOllama(item.name, model))?.size : undefined;
    } catch {
      signal.throwIfAborted();
      return;
    }
  }
}
