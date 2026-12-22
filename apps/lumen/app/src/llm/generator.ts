import { APICallError, generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output, streamText } from 'ai';
import { LumenError } from '../errors';
import { RecordExtractor } from '../generate/record-extractor';
import type { GenerateInput, Generator, StreamRecords, TextInput } from '../generate/types';
import { type Fetch, pinnedFetch } from '../net/pinned-fetch';
import { containsSecret } from '../secrets/redact';
import type { SecretStore } from '../secrets/store';
import { replyRecords, streamingUnsupported } from './stream-reply';
import { LLM_PROVIDERS, type LlmProvider, providerConnection } from './providers';
import { instructions, outputSchema, recordsPrompt } from './prompts';

// The SDK prints its warnings to the console, outside Lumen's redaction.
(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false;

/** Every property name and string value in `value`, at any depth. */
function* strings(value: unknown): IterableIterator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item);
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      yield key;
      yield* strings(item);
    }
  }
}

/**
 * Whether a successful reply repeats the key: the raw output text, which still
 * holds properties the schema dropped, and every property name and string value
 * of the parsed output.
 */
export function outputHoldsSecret(text: string, output: unknown, secret: string) {
  return [text, ...strings(output)].some((item) => containsSecret(item, secret));
}

/**
 * Turns a provider failure into a code. The provider's own text is discarded:
 * error bodies can repeat the key that was sent.
 */
export function toProviderError(error: unknown): LumenError {
  if (error instanceof LumenError) return error;
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    const code =
      status === 401 || status === 403
        ? 'provider_auth'
        : status === 429
          ? 'provider_rate_limited'
          : status === 404
            ? 'provider_model_not_found'
            : status === 400
              ? 'provider_rejected'
              : 'provider_error';
    return new LumenError(code, 502, status ? `HTTP ${status}` : undefined);
  }
  if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
    return new LumenError('generation_empty', 502);
  }
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return new LumenError('provider_timeout', 504);
  return new LumenError('provider_error', 502);
}

export function summaryOptions(provider: string, model: string): Record<string, Record<string, string | { includeThoughts: boolean }>> | undefined {
  if (provider === 'openai' && /^(?:gpt-[56]|o[34])(?:[.-]|$)/.test(model)) {
    return { openai: { reasoningSummary: 'auto' } };
  }
  if (provider === 'google' && /^gemini-(?:2\.5|[34])(?:[.-]|$)/.test(model)) {
    return { google: { thinkingConfig: { includeThoughts: true } } };
  }
  return undefined;
}

export function llmGenerator(provider: LlmProvider, secrets: SecretStore, baseFetch?: Fetch): Generator {
  const host = new URL(provider.baseURL).host;
  const key = async (model: string) => {
    // A model name is placed in a URL path by some providers.
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(model) || model.includes('..')) {
      throw new LumenError('invalid_model');
    }
    const apiKey = await secrets.get(provider.secret);
    if (!apiKey) throw new LumenError('key_missing');
    return apiKey;
  };
  const prepare = async (model: string) => {
    const apiKey = await key(model);
    return (input: GenerateInput) => send(apiKey, input);
  };
  /** A plain text answer, such as one about the user's records. */
  const prepareText = async (model: string) => {
    const apiKey = await key(model);
    return async (input: TextInput) => {
      const fetcher = pinnedFetch((target) => target === host, baseFetch);
      try {
        const result = await generateText({
          model: provider.model(providerConnection(provider, apiKey, fetcher), model),
          system: input.system,
          messages: input.messages,
          maxOutputTokens: input.maxOutputTokens ?? 4_000,
          providerOptions: input.onSummary ? summaryOptions(provider.id, model) : undefined,
          maxRetries: 0,
          abortSignal: input.signal,
        });
        input.onUsage?.(result.usage);
        if (containsSecret(result.text, apiKey)) throw new LumenError('provider_key_echoed', 502);
        // Only documented user-facing summaries from these endpoints. Never relay raw reasoning blocks from other adapters.
        if (input.onSummary && summaryOptions(provider.id, model)) {
          const summary = result.reasoningText ?? '';
          if (!containsSecret(summary, apiKey)) input.onSummary(summary, result.usage.outputTokenDetails?.reasoningTokens);
        }
        return result.text;
      } catch (error) {
        throw toProviderError(error);
      }
    };
  };
  async function send(apiKey: string, input: GenerateInput, fetchOverride = baseFetch) {
    const fetcher = pinnedFetch((target) => target === host, fetchOverride);
    try {
      const result = await generateText({
        model: provider.model(providerConnection(provider, apiKey, fetcher), input.model),
        system: instructions(input.locale),
        prompt: recordsPrompt(input),
        output: Output.object({ schema: outputSchema(input.fields) }),
        maxOutputTokens: Math.min(1_500 + input.count * 600, 16_000),
        // A failed call is not repeated: every attempt can cost money.
        maxRetries: 0,
        abortSignal: input.signal,
      });
      input.onUsage?.(result.usage);
      // A reply that repeats the key is refused whole, before anything is stored.
      if (outputHoldsSecret(result.text, result.output, apiKey)) throw new LumenError('provider_key_echoed', 502);
      return result.output.records;
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error) && error.usage) input.onUsage?.(error.usage);
      throw toProviderError(error);
    }
  }
  async function stream(apiKey: string, input: GenerateInput, output: StreamRecords) {
    let nonStreaming: Response | undefined;
    let unsupported = false;
    const fetcher = pinnedFetch((target) => target === host, async (request, init) => {
      const response = await (baseFetch ?? fetch)(request, init);
      unsupported = streamingUnsupported(response.status);
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        // A compatible server may return an ordinary completion even when asked to stream.
        nonStreaming = response;
        throw new LumenError('provider_non_streaming', 502);
      }
      return response;
    });
    const extractor = new RecordExtractor();
    let accepted = false;
    try {
      const result = streamText({
        model: provider.model(providerConnection(provider, apiKey, fetcher), input.model),
        system: instructions(input.locale),
        prompt: recordsPrompt(input),
        output: Output.object({ schema: outputSchema(input.fields) }),
        maxOutputTokens: Math.min(1_500 + input.count * 600, 16_000),
        maxRetries: 0,
        abortSignal: input.signal,
        onFinish: ({ usage }) => input.onUsage?.(usage),
        // The stream consumer translates errors before logging them.
        onError: () => {},
      });
      for await (const part of result.fullStream) {
        if (part.type === 'error') throw part.error;
        if (part.type !== 'text-delta') continue;
        extractor.push(part.text, (record, raw) => {
          if (outputHoldsSecret(raw, record, apiKey)) throw new LumenError('provider_key_echoed', 502);
          if (output.add(record)) accepted = true;
        });
      }
    } catch (error) {
      if (input.signal.aborted || accepted || (!nonStreaming && !unsupported)) throw toProviderError(error);
      const cached = nonStreaming;
      // Reuse a successful response locally. Retry via the ordinary API only after
      // the server refused streaming at the HTTP layer, before any model output.
      output.reset();
      for (const record of await send(apiKey, input, cached ? async () => cached : baseFetch)) output.add(record);
      return;
    }
    if (outputHoldsSecret(extractor.text, undefined, apiKey)) throw new LumenError('provider_key_echoed', 502);
    if (!accepted) {
      const records = replyRecords(extractor.text);
      if (records.length) {
        output.reset();
        for (const record of records) {
          if (outputHoldsSecret('', record, apiKey)) throw new LumenError('provider_key_echoed', 502);
          output.add(record);
        }
      }
    }
  }

  return {
    id: provider.id,
    label: provider.label,
    defaultModel: provider.defaultModel,
    ready: () => secrets.has(provider.secret),
    prepare,
    prepareStream: async (model) => {
      const apiKey = await key(model);
      return (input, output) => stream(apiKey, input, output);
    },
    prepareText,
    generate: async (input) => (await prepare(input.model))(input),
  };
}

export const llmGenerators = (secrets: SecretStore, baseFetch?: Fetch) =>
  LLM_PROVIDERS.map((provider) => llmGenerator(provider, secrets, baseFetch));
