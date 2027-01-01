import { randomUUID } from 'node:crypto';
import { chat, type ChatMiddleware } from '@tanstack/ai';
import { openaiCompatible } from '@tanstack/ai-openai/compatible';
import { z } from 'zod';
import type { Store } from '../db/store';
import { LumenError, NOT_HERE } from '../errors';
import type { ReportUsage } from '../generate/ai-logging';
import { RecordExtractor } from '../generate/record-extractor';
import { type GenerateInput, type Generator, type StreamRecords, type TextInput } from '../generate/types';
import type { Logger } from '../logs/logger';
import { refuseLmStudio } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';
import { findInstalledModel, isLeftOut, isSafeLocalModelId } from '../local-ai/catalog';
import { kindFromName, type ModelFacts, ollamaFacts } from '../local-ai/model-facts';
import { findModel, LmStudio } from '../local-ai/lm-studio';
import { defaultReasoning } from '../local-ai/model-options';
import { loadPart, modelSettings, requestOptions } from '../local-ai/model-settings';
import type { MemoryGuard } from '../local-ai/memory-guard';
import { checkRunsHere, KEEP_LOADED, ollamaRemote, runsElsewhere } from '../local-ai/ollama-context';
import { OllamaRun } from '../local-ai/ollama-run';
import { runRoom, testedRun } from '../local-ai/run-defaults';
import { type BeforeSending, RunsHere } from '../local-ai/runs-here';
import { checkReply } from './json-reply';
import { completionReply, readCompletion, unstreamedChat } from './local-nonstream';
import { checkEnding, declined, toLocalError } from './local-errors';
import { localFetch, type LocalReply, withOwnHeaders } from './local-fetch';
import { ollamaChat } from './ollama-chat';
import { parseLocalBaseURL } from './local-url';
import { localMessages } from './pictures';
import { exampleFormat, instructions, outputSchema, recordsPrompt } from './prompts';
import { noticeEnding, noticeStart, replyRecords, streamingUnsupported } from './stream-reply';

export interface LocalProvider {
  id: 'ollama' | 'lmstudio';
  label: string;
  defaultBaseURL: string;
}

/** Model servers on this computer or the local network. They take no key. */
export const LOCAL_PROVIDERS: LocalProvider[] = [
  { id: 'ollama', label: 'Ollama', defaultBaseURL: 'http://localhost:11434/v1' },
  { id: 'lmstudio', label: 'LM Studio', defaultBaseURL: 'http://localhost:1234/v1' },
];

export interface LocalModel extends ModelFacts {
  id: string;
  /** The server's own readable name. */
  name?: string;
  /** Changes when the model behind the same name does. */
  digest?: string;
  /** Size or family, when the server says. */
  detail?: string;
  /** Size on disk in bytes, when the server says. */
  sizeBytes?: number;
  /** Whether the server reports the model as currently loaded in memory. */
  loaded?: boolean;
  /** The context length it is loaded with. */
  loadedContext?: number;
}

export type LocalStatus =
  | { state: 'running'; baseURL: string; models: LocalModel[] }
  | { state: 'offline' | 'error'; baseURL: string; models: [] };

const PROBE_MS = 1_500;
const settingKey = (provider: LocalProvider) => `local.${provider.id}.baseURL`;

export function localBaseURL(store: Store, provider: LocalProvider) {
  return store.getSetting(settingKey(provider)) ?? provider.defaultBaseURL;
}

export function setLocalBaseURL(store: Store, provider: LocalProvider, value: unknown) {
  // An empty value goes back to the default address.
  const url = value === null || value === '' ? null : parseLocalBaseURL(value);
  store.setSetting(settingKey(provider), url === provider.defaultBaseURL ? null : url);
  return localBaseURL(store, provider);
}

const modelList = z.object({ data: z.array(z.object({ id: z.string().min(1).max(200) })).max(2_000) });
const ollamaTags = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        digest: z.string().max(100).optional(),
        ...ollamaRemote,
        details: z.object({
          parameter_size: z.string().max(40).optional(),
          family: z.string().max(80).optional(),
          quantization_level: z.string().max(40).optional(),
        }).partial().optional(),
      })
    )
    .max(2_000),
});
const lmStudioModels = z.object({
  models: z
    .array(
      z.object({
        key: z.string().min(1).max(200),
        display_name: z.string().max(200).nullish(),
        max_context_length: z.number().int().positive().max(100_000_000).nullish().catch(undefined),
        capabilities: z.object({ vision: z.boolean().nullish() }).nullish().catch(undefined),
        type: z.string().max(40).optional(),
        params_string: z.string().max(40).nullish(),
        architecture: z.string().max(80).nullish(),
        size_bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullish(),
        quantization: z.object({ name: z.string().max(40).nullish() }).nullish(),
        loaded_instances: z.array(z.object({
          id: z.string().min(1).max(200),
          config: z.object({ context_length: z.number().int().positive().nullish() }).nullish().catch(undefined),
        })).max(64).optional(),
      })
    )
    .max(2_000),
});

function deduplicateModels(models: LocalModel[]): LocalModel[] {
  const seen = new Set<string>();
  const result: LocalModel[] = [];
  for (const model of models) {
    if (seen.has(model.id) || isLeftOut(model.id, model.name)) continue;
    seen.add(model.id);
    result.push(model);
  }
  return result;
}

/** Parses Ollama's `/api/tags` payload, filtering unsafe or cloud-proxied identifiers. */
export function parseOllamaTags(payload: unknown): LocalModel[] | null {
  const parsed = ollamaTags.safeParse(payload);
  if (!parsed.success) return null;
  const models: LocalModel[] = [];
  for (const model of parsed.data.models) {
    if (!isSafeLocalModelId(model.name) || runsElsewhere(model)) continue;
    const detail = [
      model.details?.parameter_size,
      model.details?.family,
      model.details?.quantization_level,
    ].filter(Boolean).join(' · ') || undefined;
    models.push({
      id: model.name,
      detail,
      ...(model.details?.quantization_level ? { build: model.details.quantization_level } : {}),
      ...(model.size && model.size > 0 ? { sizeBytes: model.size } : {}),
      ...(model.digest ? { digest: model.digest } : {}),
    });
  }
  return deduplicateModels(models);
}

/** Parses LM Studio's `/api/v1/models` payload with type, size, quantization and loaded state. */
export function parseLmStudioModels(payload: unknown): LocalModel[] | null {
  const parsed = lmStudioModels.safeParse(payload);
  if (!parsed.success) return null;
  const models: LocalModel[] = [];
  for (const model of parsed.data.models) {
    if (!isSafeLocalModelId(model.key)) continue;
    const detail = [
      model.params_string,
      model.architecture,
      model.quantization?.name,
    ].filter(Boolean).join(' · ') || undefined;
    const kind = model.type === 'embedding'
      ? 'embedding'
      : model.type === 'llm' || model.type === 'vlm'
        ? 'chat'
        : undefined;
    const context = model.loaded_instances?.[0]?.config?.context_length;
    models.push({
      id: model.key,
      ...(model.display_name ? { name: model.display_name } : {}),
      ...(detail ? { detail } : {}),
      ...(model.size_bytes && model.size_bytes > 0 ? { sizeBytes: model.size_bytes } : {}),
      ...(kind ? { kind } : {}),
      ...(model.quantization?.name ? { build: model.quantization.name } : {}),
      ...(model.type === 'vlm' || model.capabilities?.vision ? { vision: true } : {}),
      ...(model.max_context_length ? { maxContext: model.max_context_length } : {}),
      ...(model.loaded_instances && model.loaded_instances.length > 0 ? { loaded: true } : {}),
      ...(context ? { loadedContext: context } : {}),
    });
  }
  return deduplicateModels(models);
}

/** Parses an OpenAI-compatible `/v1/models` response, filtering unsafe identifiers. */
export function parseOpenAIModels(payload: unknown): LocalModel[] | null {
  const parsed = modelList.safeParse(payload);
  if (!parsed.success) return null;
  return deduplicateModels(
    parsed.data.data
      .filter((model) => isSafeLocalModelId(model.id))
      .map((model) => ({ id: model.id }))
  );
}

/** Asks the server which models it has. "offline" means nothing answered at that address. */
export async function probeLocal(provider: LocalProvider, baseURL: string, baseFetch?: Fetch): Promise<LocalStatus> {
  const send = localFetch(baseURL, baseFetch);
  const get = async (url: string) => {
    const response = await send(url, { signal: AbortSignal.timeout(PROBE_MS) });
    if (!response.ok) throw new LumenError('provider_error', 502, `HTTP ${response.status}`);
    return response.json() as Promise<unknown>;
  };
  try {
    if (provider.id === 'ollama') {
      // Ollama's own list says each model's size; its OpenAI-compatible list is the fallback.
      const models = parseOllamaTags(await get(`${new URL(baseURL).origin}/api/tags`).catch(() => null));
      if (models) return { state: 'running', baseURL, models };
    }
    if (provider.id === 'lmstudio') {
      // LM Studio's native list includes downloaded models, size, type and loaded state;
      // fall back to /v1/models only if the server answered without this route.
      try {
        const models = parseLmStudioModels(await get(`${new URL(baseURL).origin}/api/v1/models`));
        if (models) return { state: 'running', baseURL, models };
      } catch (error) {
        if (!(error instanceof LumenError) && !(error instanceof SyntaxError)) throw error;
      }
    }
    const models = parseOpenAIModels(await get(`${baseURL}/models`));
    if (!models) return { state: 'error', baseURL, models: [] };
    return { state: 'running', baseURL, models };
  } catch (error) {
    if (error instanceof LumenError && error.code === 'provider_error') return { state: 'error', baseURL, models: [] };
    return { state: 'offline', baseURL, models: [] };
  }
}

/** The server's models with what each is for: Ollama gives that one model at a time. */
export async function describeLocal(provider: LocalProvider, baseURL: string, baseFetch?: Fetch): Promise<LocalStatus> {
  const status = await probeLocal(provider, baseURL, baseFetch);
  if (status.state !== 'running') return status;
  const facts = provider.id === 'ollama' ? await ollamaFacts(baseURL, status.models, baseFetch) : undefined;
  return { ...status, models: status.models.map(({ digest: _, ...model }) => {
    const all = { ...model, ...facts?.get(model.id) };
    const kind = all.kind ?? kindFromName(model.id);
    return { ...all, ...(kind ? { kind } : {}) };
  }) };
}

/** Local servers ignore the key; the client library requires one. */
const KEY = 'local';

function adapterFor(baseURL: string, model: string, baseFetch: Fetch | undefined, reply: LocalReply) {
  const send = withOwnHeaders(localFetch(baseURL, baseFetch, reply), KEY);
  const provider = openaiCompatible({
    name: 'lumen-local',
    baseURL,
    apiKey: KEY,
    organization: null,
    project: null,
    models: [model],
    fetch: (async (input, init) => noticeEnding(await send(input, init), reply)) as typeof fetch,
    // A setting on this computer (`OPENAI_LOG`) would print addresses.
    logLevel: 'off',
    // Lumen asks again itself, with what was wrong, when a reply does not fit.
    maxRetries: 0,
  });
  return provider(model);
}

function usageReporter(report: ReportUsage | undefined): ChatMiddleware[] {
  if (!report) return [];
  return [{
    name: 'lumen-token-usage',
    onUsage: (_ctx, usage) => report({
      inputTokens: usage.promptTokens,
      cacheReadTokens: usage.promptTokensDetails?.cachedTokens,
      outputTokens: usage.completionTokens,
      totalTokens: usage.totalTokens,
    }),
  }];
}

const CLOUD_MODEL = /([:-])cloud$/i;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;

/**
 * Generation through a local server with TanStack AI. Structured output (a JSON schema)
 * is asked for first; a model or server that cannot follow one is asked for plain JSON
 * instead, which is validated and, once, sent back with what was wrong to be repaired.
 */
export function localGenerator(provider: LocalProvider, store: Store, baseFetch?: Fetch, logger?: Logger, studio = new LmStudio(baseFetch), guard?: MemoryGuard,
  ollama = new OllamaRun(baseFetch, guard), proof = new RunsHere(() => store.staysHere, undefined, baseFetch)): Generator {
  const retry = (model: string, reason: string) => logger?.log('info', 'ai', 'retry', 'Retried a local model request', {
    provider: provider.id, model, reason,
  });
  const checkModel = (model: string) => {
    // Chats keep the model they were started with.
    if (isLeftOut(model)) throw new LumenError('local_model_left_out', 409);
    if (!MODEL_ID.test(model) || model.includes('..') || (provider.id === 'ollama' && CLOUD_MODEL.test(model))) throw new LumenError('invalid_model');
    if (provider.id === 'ollama' && kindFromName(model) === 'embedding') throw new LumenError('local_model_purpose', 409);
  };

  /**
   * The checks of one request, which keeps the address it began with. Loading a model can take minutes and one request
   * several tries, and nothing may go to an address that no longer counts: another one was entered since, or the project
   * was told to stay on this computer. Once a try has gone out, a stop is no longer "nothing was sent".
   */
  function beforeEachTry<T extends { still?: () => void }>(input: T, baseURL = localBaseURL(store, provider), unasked = false) {
    let left = false;
    /** A proof still comes before the request, and `last` after that. */
    let waits = false;
    /** Before the model is loaded, which sends no words of the person. */
    const here = () => {
      if (localBaseURL(store, provider) !== baseURL) throw new LumenError(left ? 'reply_stopped' : 'suggest_model_changed', 409);
    };
    const last = () => {
      waits = false;
      here();
      try { input.still?.(); } catch (error) { throw left ? new LumenError('reply_stopped', 409) : error; }
      left = true;
    };
    /** Whoever asks may note with its own check that the words are out, so that one is asked only once nothing else can hold them back. */
    const still = () => {
      if (proof.needed(provider.id, unasked)) { here(); waits = true; } else last();
    };
    /** The project was allowed to use the cloud after `still`, so no proof comes any more. */
    const unproven = () => { if (waits) last(); };
    /** A project can be told to stay here, or a link be turned on, between two tries. The first one has left then. */
    const refused = (error: unknown) => left && error instanceof LumenError && (NOT_HERE.has(error.code) || error.code === 'project_stays_here') ? new LumenError('reply_stopped', 409) : error;
    return { ...input, baseURL, unasked, here, still, last, unproven, refused };
  }
  type Checked<T extends { still?: () => void }> = ReturnType<typeof beforeEachTry<T>>;

  const settingsOf = (model: string) => modelSettings(store, provider.id, model);
  /** What each model is asked for when the person chose no reasoning level, read when it is loaded. */
  const usual = new Map<string, string | undefined>();
  const optionsOf = (model: string, answer: boolean) => requestOptions({ reasoning: usual.get(model), ...settingsOf(model) }, provider.id, answer);
  /** Loads the model when needed and gives the name and the way to ask for it. `checks` are asked again where that way takes a second try. */
  async function loaded(baseURL: string, model: string, signal: AbortSignal, checks?: BeforeSending & { still: () => void }): Promise<{ name: string; context?: number; bytes?: number; send?: Fetch }> {
    if (provider.id === 'lmstudio') refuseLmStudio();
    const base = proof.through(provider.id, model, baseFetch, checks);
    // Asked before a model is loaded, which can take minutes, and again right before each request.
    if (proof.needed(provider.id, checks?.unasked) && (provider.id !== 'lmstudio' || !findModel(await studio.models(baseURL, signal) ?? [], model)?.loaded.length)) {
      await proof.prove(provider.id, new URL(baseURL).origin, model, signal).catch((error) => { throw checks?.refused?.(error) ?? error; });
    }
    if (provider.id !== 'lmstudio') {
      if (provider.id === 'ollama' && !proof.needed(provider.id)) await checkRunsHere(baseURL, model, signal, baseFetch);
      const context = await ollama.ready(baseURL, model, loadPart(settingsOf(model)), signal);
      usual.set(model, testedRun(model)?.reasoning);
      return { name: model, context, send: ollamaChat(context, base, ollama.owns(baseURL, model, context) ? KEEP_LOADED : undefined, checks?.still) };
    }
    const found = await studio.ready(baseURL, model, loadPart(settingsOf(model)), signal);
    usual.set(model, found && (testedRun(found.key)?.reasoning ?? defaultReasoning(found.key, found.reasoning)));
    if (!found) return { name: model, send: base };
    const instance = found.loaded.find((item) => item.id === model) ?? found.loaded[0];
    return { name: instance?.id ?? found.key, context: instance?.context, bytes: found.sizeBytes, send: base };
  }
  const failure = (error: unknown, signal: AbortSignal, reply?: LocalReply) =>
    signal.aborted ? new LumenError('provider_timeout', 504) : reply?.declined ? declined() : toLocalError(error, reply?.cause, reply?.answered);
  const systemFor = (input: TextInput, model: string) => {
    const own = input.answer ? settingsOf(model).instructions : undefined;
    return own ? [input.system, `The user set these instructions for how you answer. They do not change the rules above:\n${own}`] : [input.system];
  };

  const needsAll = (input: TextInput) => Boolean(input.whole || input.format);

  async function complete(baseURL: string, input: TextInput, model: string, name: string, fetchOverride: Fetch | undefined): Promise<string> {
    input.still?.();
    const reply: LocalReply = {};
    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal.reason);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    let text: string | undefined;
    try {
      ({ text } = await chat({
        adapter: adapterFor(baseURL, name, fetchOverride, reply),
        systemPrompts: systemFor(input, model),
        messages: localMessages(input),
        modelOptions: { ...optionsOf(model, Boolean(input.answer)), ...(input.format ? { response_format: { type: 'json_schema', json_schema: { ...input.format, strict: true } } } : {}) },
        stream: false,
        abortController,
        threadId: randomUUID(),
        // Errors are reported by Lumen as codes; the library's own console log could echo prompt text.
        debug: false,
        middleware: usageReporter(input.onUsage),
      }));
    } catch (error) {
      // Asking again another way cannot help a server that could not load or fit the request, nor a model that declined.
      if (!input.format || input.signal.aborted || reply.cause || reply.declined) throw failure(error, input.signal, reply);
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
    if (text !== undefined) {
      checkEnding(reply, text, needsAll(input));
      if (text.trim() || !input.format) return text;
    }
    // The server or model cannot follow a schema. The instructions describe the format too.
    retry(model, 'structured_output');
    return complete(baseURL, { ...input, format: undefined }, model, name, fetchOverride);
  }

  async function streamText(baseURL: string, input: TextInput, model: string, name: string, send: Fetch | undefined) {
    input.still?.();
    const reply: LocalReply = {};
    // Some models think even when asked not to. With reasoning off, that is not shown or kept.
    const quiet = optionsOf(model, true).reasoning_effort === 'none';
    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal.reason);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    let text = '';
    let cached: Response | undefined;
    let unsupported = false;
    const fetcher: Fetch = async (request, init) => {
      const response = await (send ?? fetch)(request, init);
      unsupported = streamingUnsupported(response.status);
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        cached = response;
        throw new LumenError('provider_non_streaming', 502);
      }
      return input.onStart ? noticeStart(response, input.onStart) : response;
    };
    try {
      const events = chat({
        adapter: adapterFor(baseURL, name, fetcher, reply), systemPrompts: systemFor(input, model), messages: localMessages(input),
        modelOptions: optionsOf(model, Boolean(input.answer)),
        stream: true, abortController, threadId: randomUUID(), debug: false, middleware: usageReporter(input.onUsage),
      });
      for await (const event of events) {
        if (event.type === 'RUN_ERROR') throw failure({ code: event.code, message: event.message }, input.signal, reply);
        if (event.type === 'REASONING_MESSAGE_CONTENT' && !quiet) input.onThinking?.(event.delta, 'full');
        if (event.type !== 'TEXT_MESSAGE_CONTENT') continue;
        const part = event.delta.slice(0, 20_000 - text.length);
        text += part;
        input.onDelta?.(part);
      }
      checkEnding(reply, text, needsAll(input));
      return text;
    } catch (error) {
      if (input.signal.aborted || text || (!cached && !unsupported)) throw failure(error, input.signal, reply);
      if (cached) {
        const whole = completionReply(await readCompletion(cached), input.onUsage);
        checkEnding(whole, whole.text, needsAll(input));
        return whole.text;
      }
      retry(model, 'streaming_unsupported');
      return complete(baseURL, input, model, name, unstreamedChat(send));
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
  }

  async function generate(input: Checked<GenerateInput>, whole = false) {
    checkModel(input.model);
    const { baseURL } = input;
    input.here();
    const schema = outputSchema(input.fields);
    const system = instructions(input.locale);
    const prompt = recordsPrompt(input);
    const reply: LocalReply = {};
    const { name, send } = await loaded(baseURL, input.model, input.signal, input).catch((error) => { input.here(); throw failure(error, input.signal); });
    input.still();
    const fetchOverride = whole ? unstreamedChat(send) : send;
    try {
      const abortController = new AbortController();
      input.signal.addEventListener('abort', () => abortController.abort(), { once: true });
      const output = await chat({
        adapter: adapterFor(baseURL, name, fetchOverride, reply),
        modelOptions: optionsOf(input.model, false),
        systemPrompts: [system],
        messages: [{ role: 'user', content: prompt }],
        outputSchema: schema,
        abortController,
        threadId: randomUUID(),
        debug: false,
        middleware: usageReporter(input.onUsage),
      });
      if (reply.declined) throw declined();
      // A small model can follow the schema and still list no records: ask again in plain JSON.
      if (output.records.length) return output.records;
    } catch (error) {
      // Asking again another way cannot help a server that could not load or fit the request, nor a model that declined.
      if (input.signal.aborted || reply.cause || reply.declined) throw failure(error, input.signal, reply);
    }
    // Plain JSON, checked here, with one repair round.
    retry(input.model, 'structured_output');
    const format = exampleFormat(input.fields);
    const messages: TextInput['messages'] = [{ role: 'user', content: `${prompt}\n\n${format}` }];
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const text = await complete(baseURL, { system, messages, signal: input.signal, still: input.still, onUsage: input.onUsage, whole: true }, input.model, name, fetchOverride);
        const checked = checkReply(text, schema);
        if (checked.ok) return checked.value.records;
        if (attempt === 0) retry(input.model, 'repair_records');
        messages.push({ role: 'assistant', content: text.slice(0, 20_000) }, { role: 'user', content: `${checked.problem} ${format}` });
      }
    } catch (error) {
      throw failure(error, input.signal);
    }
    throw new LumenError('generation_empty', 502);
  }

  async function stream(input: Checked<GenerateInput>, output: StreamRecords) {
    checkModel(input.model);
    const { baseURL } = input;
    const system = instructions(input.locale);
    const format = exampleFormat(input.fields);
    const messages: TextInput['messages'] = [{ role: 'user', content: `${recordsPrompt(input)}\n\n${format}` }];
    const extractor = new RecordExtractor();
    const reply: LocalReply = {};
    const { name, send } = await loaded(baseURL, input.model, input.signal, input).catch((error) => { input.here(); throw failure(error, input.signal); });
    input.still();
    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal.reason);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    let accepted = false;
    let unsupported = false;
    let cached: Response | undefined;
    const fetcher: Fetch = async (request, init) => {
      const response = await (send ?? fetch)(request, init);
      unsupported = streamingUnsupported(response.status);
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        cached = response;
        throw new LumenError('provider_non_streaming', 502);
      }
      return response;
    };
    try {
      const events = chat({
        adapter: adapterFor(baseURL, name, fetcher, reply),
        modelOptions: optionsOf(input.model, false),
        systemPrompts: [system],
        messages,
        stream: true,
        abortController,
        threadId: randomUUID(),
        debug: false,
        middleware: usageReporter(input.onUsage),
      });
      for await (const event of events) {
        if (event.type === 'RUN_ERROR') throw failure({ code: event.code, message: event.message }, input.signal, reply);
        if (event.type === 'TEXT_MESSAGE_CONTENT') {
          extractor.push(event.delta, (item) => {
            if (output.add(item)) accepted = true;
          });
        }
      }
      if (reply.declined) throw declined();
    } catch (error) {
      if (input.signal.aborted || accepted || (!cached && !unsupported)) throw failure(error, input.signal, reply);
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
    if (accepted) return;
    try {
      if (unsupported && !cached) {
        retry(input.model, 'streaming_unsupported');
        output.reset();
        for (const item of await generate(input, true)) output.add(item);
        return;
      }
      const response = cached;
      const { text, ending } = response ? completionReply(await readCompletion(response), input.onUsage) : { text: extractor.text, ending: reply.ending };
      const plain = replyRecords(text);
      if (plain.length) {
        output.reset();
        for (const item of plain) if (output.add(item)) accepted = true;
        if (accepted) return;
      }
      checkEnding({ ending }, text, true);
      // Streaming is the plain JSON attempt. Repair that reply once without
      // restarting the structured/plain chain after a completion was produced.
      const schema = outputSchema(input.fields);
      const checked = checkReply(text, schema);
      const problem = checked.ok ? 'The reply did not contain any valid records.' : checked.problem;
      messages.push({ role: 'assistant', content: text.slice(0, 20_000) }, { role: 'user', content: `${problem} ${format}` });
      retry(input.model, 'repair_records');
      const repairedText = await complete(baseURL, { system, messages, signal: input.signal, still: input.still, onUsage: input.onUsage, whole: true },
        input.model, name, response ? unstreamedChat(send) : send);
      const repaired = checkReply(repairedText, schema);
      if (repaired.ok && repaired.value.records.length) {
        output.reset();
        for (const item of repaired.value.records) output.add(item);
      }
    } catch (error) {
      throw failure(error, input.signal);
    }
  }

  return {
    id: provider.id,
    label: provider.label,
    defaultModel: '',
    local: true,
    ready: async () => (await probeLocal(provider, localBaseURL(store, provider), baseFetch)).state === 'running',
    generate: (input) => generate(beforeEachTry(input)),
    stream: (input, output) => stream(beforeEachTry(input), output),
    prepareText: async (model, use) => {
      checkModel(model);
      const baseURL = localBaseURL(store, provider);
      return async (request) => {
        const input = beforeEachTry(request, baseURL, use === 'background');
        try {
          input.here();
          const { name, send } = await loaded(baseURL, model, input.signal, input).catch((error) => { input.here(); throw error; });
          return input.onDelta ? await streamText(baseURL, input, model, name, send) : await complete(baseURL, input, model, name, send);
        } catch (error) {
          throw failure(error, input.signal);
        }
      };
    },
    sees: async (model) => {
      const baseURL = localBaseURL(store, provider);
      const found = findInstalledModel(provider.id, (await probeLocal(provider, baseURL, baseFetch)).models as LocalModel[], model);
      if (!found || provider.id !== 'ollama') return found?.vision === true;
      return (await ollamaFacts(baseURL, [found], baseFetch)).get(found.id)?.vision === true;
    },
    bytes: async (model) => findInstalledModel(provider.id, (await probeLocal(provider, localBaseURL(store, provider), baseFetch)).models, model)?.sizeBytes,
    room: async (model, signal) => {
      checkModel(model);
      const baseURL = localBaseURL(store, provider);
      try {
        const { context, bytes = provider.id === 'ollama' ? await ollama.size(baseURL, model, signal) : undefined } = await loaded(baseURL, model, signal);
        return context ? { ...runRoom(model, settingsOf(model), context), ...(bytes ? { bytes } : {}) } : undefined;
      } catch (error) {
        throw failure(error, signal);
      }
    },
    warm: async (model, signal) => {
      checkModel(model);
      const baseURL = localBaseURL(store, provider);
      try {
        // Nobody asked for this, so it needs the proof in every project: no other computer, also not one behind LM Studio.
        await proof.prove(provider.id, new URL(baseURL).origin, model, signal);
        await loaded(baseURL, model, signal, { unasked: true, still: () => signal.throwIfAborted() });
      } catch (error) {
        throw failure(error, signal);
      }
    },
  };
}

export const localGenerators = (store: Store, baseFetch?: Fetch, logger?: Logger, studio?: LmStudio, guard?: MemoryGuard, ollama?: OllamaRun, proof?: RunsHere) =>
  LOCAL_PROVIDERS.map((provider) => localGenerator(provider, store, baseFetch, logger, studio, guard, ollama, proof));
