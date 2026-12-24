import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { describeLocal, LOCAL_PROVIDERS, type LocalModel, localBaseURL, type LocalProvider } from '../llm/local';
import { findInstalledModel, isLeftOut, isLoopbackBaseURL, isSafeLocalModelId } from '../local-ai/catalog';
import type { LmStudio } from '../local-ai/lm-studio';
import { SHORT_CONTEXT } from '../local-ai/memory-fit';
import { fits, type Load, type MemoryGuard, memoryFor } from '../local-ai/memory-guard';
import { loadPart, modelSettings } from '../local-ai/model-settings';
import { ollamaLoaded, unloadOllama } from '../local-ai/ollama-context';
import { contextFor } from '../local-ai/run-defaults';
import { findPick, recommend } from '../local-ai/recommendations';
import type { Fetch } from '../net/pinned-fetch';
import type { Route } from './router';

const LIMIT_MS = 15_000;

/** A model in memory now. */
export interface LoadedModel {
  provider: string;
  model: string;
  /** What the engine says it takes. LM Studio does not say. */
  bytes: number | null;
  /** Lumen's own figure for the same, measured or estimated. */
  aboutBytes: number | null;
  context: number | null;
  /** The context length Lumen would load it with. Null when it has that one, or a shorter one because memory was short. */
  lumenContext: number | null;
  /** When Ollama unloads it by itself. LM Studio does not say. */
  unloadsAt: string | null;
}

/** The memory limit for local models, what is loaded, and giving that memory back. */
export function memoryRoutes(store: Store, studio: LmStudio, guard: MemoryGuard, fetcher?: Fetch): Route[] {
  const find = (body: Record<string, unknown>) => {
    const provider = LOCAL_PROVIDERS.find((item) => item.id === body.provider);
    if (!provider) throw new LumenError('unknown_provider', 404);
    if (!isSafeLocalModelId(body.model)) throw new LumenError('local_model_name');
    return { provider, model: body.model, baseURL: localBaseURL(store, provider) };
  };
  /** Only servers on this computer use its memory. */
  const here = async () => (await Promise.all(LOCAL_PROVIDERS.map(async (provider) => {
    const baseURL = localBaseURL(store, provider);
    if (!isLoopbackBaseURL(baseURL)) return [];
    const { models } = await describeLocal(provider, baseURL, fetcher);
    return [{ provider, baseURL, models }];
  }))).flat();
  const loadOf = (item: Pick<LocalModel, 'id' | 'sizeBytes' | 'kind' | 'contextBytes'>, context: number): Load =>
    ({ model: item.id, sizeBytes: item.sizeBytes, kind: item.kind, contextBytes: item.contextBytes, context });
  /** Another app, or the engine by itself, may have loaded a model with much more than Lumen needs. */
  const other = (id: string, model: string, context?: number) => {
    const wanted = contextFor(model, modelSettings(store, id, model));
    return context && context > wanted ? wanted : null;
  };
  const loadedOf = async (servers: Awaited<ReturnType<typeof here>>): Promise<LoadedModel[]> => (await Promise.all(servers.map(async ({ provider, baseURL, models }) => {
    if (!models.length) return [];
    const about = async (item: LocalModel | undefined, context = SHORT_CONTEXT) => item ? (await memoryFor(loadOf(item, context)))?.bytes ?? null : null;
    if (provider.id === 'ollama') {
      return Promise.all((await ollamaLoaded(baseURL, fetcher) ?? []).filter((item) => !isLeftOut(item.name)).map(async (item) => ({ provider: provider.id, model: item.name,
        context: item.context_length ?? null, lumenContext: other(provider.id, item.name, item.context_length), unloadsAt: item.expires_at ?? null,
        bytes: item.size ?? null, aboutBytes: item.size ?? await about(findInstalledModel('ollama', models, item.name), item.context_length) })));
    }
    return Promise.all(models.filter((item) => item.loaded).map(async (item) => ({ provider: provider.id, model: item.id, bytes: null, context: item.loadedContext ?? null, lumenContext: item.kind === 'embedding' ? null : other(provider.id, item.id, item.loadedContext), unloadsAt: null, aboutBytes: await about(item, item.loadedContext) })));
  }))).flat();

  async function check(provider: LocalProvider, model: string, baseURL: string, asked?: number) {
    const [limit, servers] = await Promise.all([guard.read(), here()]);
    const server = servers.find((item) => item.provider.id === provider.id);
    const installed = server && findInstalledModel(provider.id, server.models, model);
    const pick = findPick(provider.id, model);
    const item = installed ?? (pick && { id: pick.id, sizeBytes: pick.sizeBytes });
    const saved = modelSettings(store, provider.id, installed?.id ?? model);
    const context = Math.min(asked ?? contextFor(installed?.id ?? model, saved), installed?.maxContext ?? Number.MAX_SAFE_INTEGER);
    const signal = AbortSignal.timeout(LIMIT_MS);
    const needAt = async (length: number) => item && memoryFor({ ...loadOf(item, length),
      ...(installed && provider.id === 'lmstudio' ? { estimate: () => studio.estimate(installed.id, { ...loadPart(saved), contextLength: length }, signal) } : {}) });
    const [need, loaded] = await Promise.all([needAt(context), loadedOf(servers)]);
    const others = loaded.filter((other) => other.provider !== provider.id || other.model !== installed?.id);
    // Another computer's memory cannot be seen from here, and a loaded model already has what it needs.
    const free = !isLoopbackBaseURL(baseURL) || limit.level === 'off' || others.length < loaded.length;
    const allowed = free || fits(need, limit.limitBytes);
    // It would load, but other apps have to make room for it.
    const tight = allowed && !free && limit.tightBytes !== null && !fits(need, limit.tightBytes);
    let shorterContext: number | null = null;
    let smaller: { provider: string; model: string; name: string; installed: boolean } | null = null;
    if (!allowed) {
      for (const length of [16_384, SHORT_CONTEXT].filter((value) => value < context)) {
        if (!fits(await needAt(length), limit.limitBytes)) continue;
        shorterContext = length;
        break;
      }
      const suits = async (other: { id: string; sizeBytes?: number }, length = SHORT_CONTEXT) => {
        const wanted = await memoryFor(loadOf(other, length));
        return Boolean(wanted && need && wanted.bytes < need.bytes && fits(wanted, limit.limitBytes));
      };
      const stored = servers.flatMap(({ provider: at, models }) => models.filter((other) => other.kind !== 'embedding' && other.sizeBytes).map((other) => ({ at, other })))
        .sort((a, b) => b.other.sizeBytes! - a.other.sizeBytes!);
      for (const { at, other } of stored) {
        if (!await suits(other)) continue;
        smaller = { provider: at.id, model: other.id, name: other.name ?? other.id, installed: true };
        break;
      }
      const machine = smaller ? undefined : await guard.memory();
      const picks = machine ? recommend('write', provider.id, machine) : {};
      for (const other of [picks.best, picks.lighter]) {
        if (smaller || !other || !await suits(other, other.context)) continue;
        smaller = { provider: provider.id, model: other.id, name: other.name, installed: false };
      }
    }
    return {
      allowed, tight, needBytes: need?.bytes ?? null, availableBytes: limit.limitBytes, source: need?.source ?? null, context: item ? context : null,
      loaded: allowed ? [] : others, shorterContext, smaller,
    };
  }

  return [
    { method: 'GET', path: '/api/local-ai/guard', handle: () => guard.read() },
    { method: 'PUT', path: '/api/local-ai/guard', handle: ({ body }) => guard.save(body) },
    {
      method: 'POST', path: '/api/local-ai/guard/check',
      handle: ({ body }) => {
        const { provider, model, baseURL } = find(body);
        const { context } = body;
        if (context !== undefined && (!Number.isSafeInteger(context) || (context as number) < 1)) throw new LumenError('invalid_request');
        return check(provider, model, baseURL, context as number | undefined);
      },
    },
    { method: 'GET', path: '/api/local-ai/loaded', handle: async () => loadedOf(await here()) },
    {
      method: 'POST', path: '/api/local-ai/unload',
      handle: async ({ body }) => {
        const { provider, model, baseURL } = find(body);
        if (!isLoopbackBaseURL(baseURL)) throw new LumenError('local_loopback_required', 409);
        const signal = AbortSignal.timeout(LIMIT_MS);
        if (provider.id === 'ollama') await unloadOllama(baseURL, model, signal, fetcher);
        else {
          const found = await studio.find(baseURL, model, signal);
          if (!found) throw new LumenError('local_settings_unsupported', 409);
          await studio.unload(baseURL, found, signal);
        }
        return loadedOf(await here());
      },
    },
  ];
}
