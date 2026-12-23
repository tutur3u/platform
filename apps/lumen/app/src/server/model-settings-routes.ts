import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import { isLoopbackBaseURL, isSafeLocalModelId } from '../local-ai/catalog';
import { roomForNotes } from '../local-ai/context-room';
import type { LocalJobs } from '../local-ai/jobs';
import type { LmStudio } from '../local-ai/lm-studio';
import { DEFAULT_KEEP_MINUTES, defaultReasoning, LOAD_SETTINGS, type ModelSetting, type ModelSettingsView, REASONING } from '../local-ai/model-options';
import { loadPart, mergeModelSettings, modelSettings, saveModelSettings } from '../local-ai/model-settings';
import type { OllamaRun } from '../local-ai/ollama-run';
import { contextFor, runRoom, testedRun } from '../local-ai/run-defaults';
import type { Route } from './router';

export function modelSettingsRoutes(store: Store, studio: LmStudio, jobs: LocalJobs, ollama: OllamaRun): Route[] {
  const target = (params: Record<string, string>, model: unknown) => {
    const provider = LOCAL_PROVIDERS.find((item) => item.id === params.id);
    if (!provider) throw new LumenError('unknown_provider', 404);
    if (typeof model !== 'string' || !isSafeLocalModelId(model)) throw new LumenError('local_model_name');
    return { id: provider.id, model, baseURL: localBaseURL(store, provider) };
  };

  async function view(id: 'ollama' | 'lmstudio', model: string, baseURL: string, signal?: AbortSignal): Promise<ModelSettingsView> {
    const settings = modelSettings(store, id, model);
    const found = id === 'lmstudio' ? await studio.find(baseURL, model, signal) : undefined;
    const levels = found ? found.reasoning.filter((level) => REASONING.some((known) => known === level)) : [];
    const here = isLoopbackBaseURL(baseURL);
    const tested = testedRun(found?.key ?? model);
    const running = id === 'ollama' ? await ollama.loaded(baseURL, model, signal) : undefined;
    // Ollama does not list levels. A model we tested without reasoning can also be asked to reason.
    if (id === 'ollama' && tested?.reasoning === 'off') levels.push('off', 'on');
    const max = found?.maxContext;
    const reasoning = tested?.reasoning ?? (found && defaultReasoning(found.key, levels));
    const contextLength = Math.min(contextFor(found?.key ?? model, {}), max ?? Number.MAX_SAFE_INTEGER);
    const next = Math.min(settings.contextLength ?? contextLength, max ?? Number.MAX_SAFE_INTEGER);
    const context = found ? found.loaded[0]?.context ?? next : id === 'ollama' ? running?.context_length ?? next : undefined;
    const supported: ModelSetting[] = [
      ...(here && (found || id === 'ollama') ? ['contextLength' as const] : []),
      ...(found && studio.controls(baseURL) ? [...(found.format === 'gguf' ? ['gpu' as const] : []), 'keepMinutes' as const] : []),
      ...(levels.length ? ['reasoning' as const] : []),
      'temperature', 'topP', ...(id === 'lmstudio' ? ['topK' as const, 'repeatPenalty' as const] : []), 'maxTokens', 'seed', 'instructions',
    ];
    const room = context ? runRoom(found?.key ?? model, settings, context) : undefined;
    return {
      model, settings, supported, reasoning: levels, loaded: Boolean(found?.loaded.length || running),
      ...(found?.reasoningDefault ? { reasoningDefault: found.reasoningDefault } : {}),
      ...(room ? { context, notes: Math.max(0, Math.min(room.chars, Math.round(roomForNotes(room, []) * 2.5 / 1_000) * 1_000)) } : {}),
      ...(max ? { maxContext: max } : {}), ...(found?.sizeBytes ? { sizeBytes: found.sizeBytes } : {}),
      defaults: { contextLength, keepMinutes: DEFAULT_KEEP_MINUTES, ...(reasoning ? { reasoning } : {}) },
    };
  }

  return [
    {
      method: 'GET', path: '/api/local-ai/model-settings/:id',
      handle: ({ params, query, signal }) => {
        const { id, model, baseURL } = target(params, query.get('model'));
        return view(id, model, baseURL, signal);
      },
    },
    {
      method: 'GET', path: '/api/local-ai/model-settings/:id/estimate',
      handle: async ({ params, query, signal }) => {
        const { id, model, baseURL } = target(params, query.get('model'));
        const asked = mergeModelSettings({}, Object.fromEntries((['contextLength', 'gpu'] as const).flatMap((name) => query.get(name) ? [[name, Number(query.get(name))]] : [])));
        const limit = AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]);
        const found = id === 'lmstudio' && studio.controls(baseURL) ? await studio.find(baseURL, model, limit) : undefined;
        return { estimate: found ? await studio.estimate(found.key, asked, limit) ?? null : null };
      },
    },
    {
      // Answer settings apply from the next question. Load settings start a job that loads the model again.
      method: 'PUT', path: '/api/local-ai/model-settings/:id',
      handle: async ({ params, body, signal }) => {
        const { id, model, baseURL } = target(params, body.model);
        const saved = modelSettings(store, id, model);
        const { supported, loaded, context, maxContext } = await view(id, model, baseURL, signal);
        const next = body.reset === true ? {} : mergeModelSettings(saved, body.settings);
        // The reasoning we tested may always be saved, as choosing the model does, even when LM Studio lists no levels.
        const tested = (name: string) => name === 'reasoning' && next.reasoning !== undefined && next.reasoning === testedRun(model)?.reasoning;
        if (Object.keys(next).some((name) => !supported.includes(name as ModelSetting) && next[name as ModelSetting] !== saved[name as ModelSetting] && !tested(name))) {
          throw new LumenError('invalid_setting');
        }
        // Asking for a length it already has saved loads it again when it is in memory with another one.
        const asked = (body.settings as { contextLength?: unknown } | undefined)?.contextLength === undefined ? undefined : next.contextLength;
        const other = loaded && asked !== undefined && Math.min(asked, maxContext ?? asked) !== context;
        const reload = other || LOAD_SETTINGS.some((name) => next[name] !== saved[name]);
        if (reload) {
          const last = loadPart(saved);
          // The settings are kept only after the model has loaded with them.
          jobs.start(id, async (job) => {
            if (id === 'ollama') await ollama.ready(baseURL, model, loadPart(next), job.signal, { again: true });
            else await studio.reload(baseURL, model, loadPart(next), last, job.signal);
            saveModelSettings(store, id, model, next);
            return undefined;
          }, { model, phase: 'loading' });
        }
        const answer = Object.fromEntries(Object.entries(next).filter(([name]) => !LOAD_SETTINGS.some((load) => load === name)));
        saveModelSettings(store, id, model, { ...answer, ...loadPart(saved) });
        return { reload };
      },
    },
  ];
}
