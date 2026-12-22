import { randomUUID } from 'node:crypto';
import { chat, type ChatMiddleware } from '@tanstack/ai';
import { openaiCompatible } from '@tanstack/ai-openai/compatible';
import { z } from 'zod';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { ReportUsage } from '../generate/ai-logging';
import { RecordExtractor } from '../generate/record-extractor';
import type { GenerateInput, Generator, StreamRecords, TextInput } from '../generate/types';
import type { Logger } from '../logs/logger';
import type { Fetch } from '../net/pinned-fetch';
import { isSafeLocalModelId } from '../local-ai/catalog';
import { checkReply } from './json-reply';
import { completionText, readCompletion, unstreamedChat } from './local-nonstream';
import { localFetch } from './local-fetch';
import { parseLocalBaseURL } from './local-url';
import { exampleFormat, instructions, outputSchema, recordsPrompt } from './prompts';
import { replyRecords, streamingUnsupported } from './stream-reply';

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

export interface LocalModel {
  id: string;
  /** Size or family, when the server says. */
  detail?: string;
  /** Size on disk in bytes, when the server says. */
  sizeBytes?: number;
  /** Whether the server explicitly marked the model for chat or embeddings. */
  kind?: 'chat' | 'embedding';
  /** Whether the server reports the model as currently loaded in memory. */
  loaded?: boolean;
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
        type: z.string().max(40).optional(),
        params_string: z.string().max(40).nullish(),
        architecture: z.string().max(80).nullish(),
        size_bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullish(),
        quantization: z.object({ name: z.string().max(40).nullish() }).nullish(),
        loaded_instances: z.array(z.object({ id: z.string().min(1).max(200) })).max(64).optional(),
      })
    )
    .max(2_000),
});

function deduplicateModels(models: LocalModel[]): LocalModel[] {
  const seen = new Set<string>();
  const result: LocalModel[] = [];
  for (const model of models) {
    if (seen.has(model.id)) continue;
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
    if (!isSafeLocalModelId(model.name)) continue;
    const detail = [
      model.details?.parameter_size,
      model.details?.family,
      model.details?.quantization_level,
    ].filter(Boolean).join(' · ') || undefined;
    models.push({
      id: model.name,
      detail,
      ...(model.size && model.size > 0 ? { sizeBytes: model.size } : {}),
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
    models.push({
      id: model.key,
      ...(detail ? { detail } : {}),
      ...(model.size_bytes && model.size_bytes > 0 ? { sizeBytes: model.size_bytes } : {}),
      ...(kind ? { kind } : {}),
      ...(model.loaded_instances && model.loaded_instances.length > 0 ? { loaded: true } : {}),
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

function adapterFor(baseURL: string, model: string, baseFetch?: Fetch) {
  const provider = openaiCompatible({
    name: 'lumen-local',
    baseURL,
    // Local servers ignore the key; the client library requires one.
    apiKey: 'local',
    organization: null,
    project: null,
    models: [model],
    fetch: localFetch(baseURL, baseFetch) as typeof fetch,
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
export function localGenerator(provider: LocalProvider, store: Store, baseFetch?: Fetch, logger?: Logger): Generator {
  const retry = (model: string, reason: string) => logger?.log('info', 'ai', 'retry', 'Retried a local model request', {
    provider: provider.id, model, reason,
  });
  const checkModel = (model: string) => {
    if (!MODEL_ID.test(model) || model.includes('..') || (provider.id === 'ollama' && CLOUD_MODEL.test(model))) throw new LumenError('invalid_model');
  };

  async function complete(baseURL: string, input: TextInput, model: string, fetchOverride = baseFetch) {
    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal.reason);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await chat({
        adapter: adapterFor(baseURL, model, fetchOverride),
        systemPrompts: [input.system],
        messages: input.messages,
        stream: false,
        abortController,
        threadId: randomUUID(),
        // Errors are reported by Lumen as codes; the library's own console log could echo prompt text.
        debug: false,
        middleware: usageReporter(input.onUsage),
      });
      return result.text;
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
  }

  async function streamText(baseURL: string, input: TextInput, model: string) {
    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal.reason);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    let text = '';
    let cached: Response | undefined;
    let unsupported = false;
    const fetcher: Fetch = async (request, init) => {
      const response = await (baseFetch ?? fetch)(request, init);
      unsupported = streamingUnsupported(response.status);
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        cached = response;
        throw new LumenError('provider_non_streaming', 502);
      }
      return response;
    };
    try {
      const events = chat({
        adapter: adapterFor(baseURL, model, fetcher), systemPrompts: [input.system], messages: input.messages,
        stream: true, abortController, threadId: randomUUID(), debug: false, middleware: usageReporter(input.onUsage),
      });
      for await (const event of events) {
        if (event.type === 'RUN_ERROR') throw toLocalError({ code: event.code });
        if (event.type !== 'TEXT_MESSAGE_CONTENT') continue;
        const part = event.delta.slice(0, 20_000 - text.length);
        text += part;
        input.onDelta?.(part);
      }
      return text;
    } catch (error) {
      if (input.signal.aborted || text || (!cached && !unsupported)) throw error;
      if (cached) return completionText(await readCompletion(cached), input.onUsage);
      retry(model, 'streaming_unsupported');
      return complete(baseURL, input, model, unstreamedChat(baseFetch));
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
  }

  async function generate(input: GenerateInput, fetchOverride = baseFetch) {
    checkModel(input.model);
    const baseURL = localBaseURL(store, provider);
    const schema = outputSchema(input.fields);
    const system = instructions(input.locale);
    const prompt = recordsPrompt(input);
    try {
      const abortController = new AbortController();
      input.signal.addEventListener('abort', () => abortController.abort(), { once: true });
      const output = await chat({
        adapter: adapterFor(baseURL, input.model, fetchOverride),
        systemPrompts: [system],
        messages: [{ role: 'user', content: prompt }],
        outputSchema: schema,
        abortController,
        threadId: randomUUID(),
        debug: false,
        middleware: usageReporter(input.onUsage),
      });
      // A small model can follow the schema and still list no records: ask again in plain JSON.
      if (output.records.length) return output.records;
    } catch (error) {
      if (input.signal.aborted) throw toLocalError(error);
    }
    // Plain JSON, checked here, with one repair round.
    retry(input.model, 'structured_output');
    const format = exampleFormat(input.fields);
    const messages: TextInput['messages'] = [{ role: 'user', content: `${prompt}\n\n${format}` }];
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const text = await complete(baseURL, { system, messages, signal: input.signal, onUsage: input.onUsage }, input.model, fetchOverride);
        const checked = checkReply(text, schema);
        if (checked.ok) return checked.value.records;
        if (attempt === 0) retry(input.model, 'repair_records');
        messages.push({ role: 'assistant', content: text.slice(0, 20_000) }, { role: 'user', content: `${checked.problem} ${format}` });
      }
    } catch (error) {
      throw toLocalError(error);
    }
    throw new LumenError('generation_empty', 502);
  }

  async function stream(input: GenerateInput, output: StreamRecords) {
    checkModel(input.model);
    const baseURL = localBaseURL(store, provider);
    const system = instructions(input.locale);
    const format = exampleFormat(input.fields);
    const messages: TextInput['messages'] = [{ role: 'user', content: `${recordsPrompt(input)}\n\n${format}` }];
    const extractor = new RecordExtractor();
    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal.reason);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    let accepted = false;
    let unsupported = false;
    let cached: Response | undefined;
    const fetcher: Fetch = async (request, init) => {
      const response = await (baseFetch ?? fetch)(request, init);
      unsupported = streamingUnsupported(response.status);
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        cached = response;
        throw new LumenError('provider_non_streaming', 502);
      }
      return response;
    };
    try {
      const events = chat({
        adapter: adapterFor(baseURL, input.model, fetcher),
        systemPrompts: [system],
        messages,
        stream: true,
        abortController,
        threadId: randomUUID(),
        debug: false,
        middleware: usageReporter(input.onUsage),
      });
      for await (const event of events) {
        if (event.type === 'RUN_ERROR') throw toLocalError({ code: event.code });
        if (event.type === 'TEXT_MESSAGE_CONTENT') {
          extractor.push(event.delta, (item) => {
            if (output.add(item)) accepted = true;
          });
        }
      }
    } catch (error) {
      if (input.signal.aborted || accepted || (!cached && !unsupported)) throw toLocalError(error);
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
    if (accepted) return;
    try {
      if (unsupported && !cached) {
        retry(input.model, 'streaming_unsupported');
        output.reset();
        for (const item of await generate(input, unstreamedChat(baseFetch))) output.add(item);
        return;
      }
      const response = cached;
      const text = response ? completionText(await readCompletion(response), input.onUsage) : extractor.text;
      const plain = replyRecords(text);
      if (plain.length) {
        output.reset();
        for (const item of plain) if (output.add(item)) accepted = true;
        if (accepted) return;
      }
      // Streaming is the plain JSON attempt. Repair that reply once without
      // restarting the structured/plain chain after a completion was produced.
      const schema = outputSchema(input.fields);
      const checked = checkReply(text, schema);
      const problem = checked.ok ? 'The reply did not contain any valid records.' : checked.problem;
      messages.push({ role: 'assistant', content: text.slice(0, 20_000) }, { role: 'user', content: `${problem} ${format}` });
      retry(input.model, 'repair_records');
      const repairedText = await complete(baseURL, { system, messages, signal: input.signal, onUsage: input.onUsage },
        input.model, response ? unstreamedChat(baseFetch) : baseFetch);
      const repaired = checkReply(repairedText, schema);
      if (repaired.ok && repaired.value.records.length) {
        output.reset();
        for (const item of repaired.value.records) output.add(item);
      }
    } catch (error) {
      throw toLocalError(error);
    }
  }

  return {
    id: provider.id,
    label: provider.label,
    defaultModel: '',
    local: true,
    ready: async () => (await probeLocal(provider, localBaseURL(store, provider), baseFetch)).state === 'running',
    generate,
    stream,
    prepareText: async (model) => {
      checkModel(model);
      const baseURL = localBaseURL(store, provider);
      return async (input) => {
        try {
          return input.onDelta ? await streamText(baseURL, input, model) : await complete(baseURL, input, model);
        } catch (error) {
          throw toLocalError(error);
        }
      };
    },
  };
}

function toLocalError(error: unknown): LumenError {
  if (error instanceof LumenError) return error;
  const details = error as { status?: unknown; code?: unknown } | null;
  const status = typeof details?.status === 'number' ? details.status : Number(details?.code);
  if (status === 404) return new LumenError('provider_model_not_found', 502);
  if (Number.isInteger(status) && status >= 400) return new LumenError('provider_error', 502, `HTTP ${status}`);
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError' || name === 'APIUserAbortError') {
    return new LumenError('provider_timeout', 504);
  }
  return new LumenError('local_unreachable', 502);
}

export const localGenerators = (store: Store, baseFetch?: Fetch, logger?: Logger) =>
  LOCAL_PROVIDERS.map((provider) => localGenerator(provider, store, baseFetch, logger));
