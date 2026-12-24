import { APICallError, generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output, streamText, ToolChoiceViolationError, type LanguageModelUsage } from 'ai';
import { LumenError } from '../errors';
import { RecordExtractor } from '../generate/record-extractor';
import { FileRefused, type GenerateInput, type Generator, type StreamRecords, type TextInput } from '../generate/types';
import { type Fetch, NotConnected, pinnedFetch } from '../net/pinned-fetch';
import type { KeyUse } from '../secrets/key-reads';
import { keyAccess, keyRemoved, waitsForKey } from '../secrets/key-use';
import { containsSecret } from '../secrets/redact';
import { keyChanged } from '../secrets/store-errors';
import type { SecretStore } from '../secrets/store';
import { liveText } from './live-text';
import { answerInRounds, type Round } from './lookup-rounds';
import { failedText } from './local-errors';
import { fileSends } from '../lookups/types';
import { withPictures } from './pictures';
import { type CachedRequest, cachedRequest, keptOnce } from './prompt-cache';
import { lowEffort, quickAnswer, replyTokens } from './reply-room';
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
  if (NoObjectGeneratedError.isInstance(error) && error.finishReason === 'length') return new LumenError('model_output_limit', 502);
  // It was told to answer now, and wanted to look something up instead.
  if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error) || ToolChoiceViolationError.isInstance(error)) {
    return new LumenError('generation_empty', 502);
  }
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return new LumenError('provider_timeout', 504);
  return new LumenError('provider_error', 502);
}

/** A PDF, a recording or a video that goes as it is. */
const holdsFile = (pictures: TextInput['pictures']) => pictures?.some(({ mime }) => !mime.startsWith('image/')) ?? false;

/** The request was turned down and held more than words and pictures, so that may be why. A file that costs time and money goes once. */
const refusedFile = ({ pictures }: TextInput, error: unknown) => APICallError.isInstance(error) && (error.statusCode === 400 || error.statusCode === 413) && holdsFile(pictures)
  ? new FileRefused(error.statusCode) : undefined;

/** OpenAI answers 400 and names this option when an account may use a model but not stream it. Nothing else is read. */
async function refusesStream(response: Response) {
  try {
    return (JSON.parse(await failedText(response)) as { error?: { param?: unknown } | null } | null)?.error?.param === 'stream';
  } catch {
    return false;
  }
}

/**
 * The size of the question, from the provider's own events, for a reply that ends early. What was
 * written until then is not known exactly, so it stays unknown and is never priced as if it were complete.
 */
function questionTokens(event: unknown): number | undefined {
  type Counts = Record<string, unknown> | null | undefined;
  const value = event as { usage?: Counts; usageMetadata?: Counts; message?: { usage?: Counts }; response?: { usage?: Counts } } | null;
  const counts = value?.message?.usage ?? value?.response?.usage ?? value?.usageMetadata ?? value?.usage;
  const parts = [counts?.input_tokens ?? counts?.prompt_tokens ?? counts?.promptTokenCount,
    counts?.cache_creation_input_tokens, counts?.cache_read_input_tokens].filter((count) => typeof count === 'number');
  return parts.length ? parts.reduce((sum, count) => sum + count, 0) : undefined;
}

export function summaryOptions(provider: string, model: string): Record<string, Record<string, string | { includeThoughts: boolean }>> | undefined {
  if (provider === 'openai' && /^(?:gpt-[56]|o[34])(?:[.-]|$)/.test(model)) {
    return { openai: { reasoningSummary: 'auto' } };
  }
  if (provider === 'google' && /^gemini-(?:2\.5|[3-9]|\d\d|helium)(?:[.-]|$)/.test(model)) {
    return { google: { thinkingConfig: { includeThoughts: true } } };
  }
  return undefined;
}

/** How long nothing may arrive after the provider's own ending before its reply counts as complete. */
const QUIET_AFTER_END = 2_000;

/** The provider said its answer is over. Only token counts and closing marks can follow, except after Google's CONTINUATION, where the SDK asks for the rest. */
function endsAnswer(event: unknown) {
  const value = event as { type?: string; candidates?: { finishReason?: unknown }[]; choices?: { finish_reason?: unknown }[] } | null;
  const reason = value?.candidates?.[0]?.finishReason ?? value?.choices?.[0]?.finish_reason;
  return ['message_stop', 'response.completed', 'response.incomplete'].includes(value?.type ?? '') || Boolean(reason && reason !== 'CONTINUATION');
}

/** Lets a reply be taken as complete while the server still holds its connection open. */
function endable(fetcher: Fetch) {
  let end = () => {};
  return {
    end: () => end(),
    fetcher: (async (request, init) => {
      const response = await fetcher(request, init);
      if (!response.ok || !response.body) return response;
      const body = new TransformStream<Uint8Array, Uint8Array>({ start: (controller) => { end = () => controller.terminate(); } });
      return new Response(response.body.pipeThrough(body), { status: response.status, headers: response.headers });
    }) satisfies Fetch,
  };
}

/** Whether any try of one request has gone out. `out` is set again for each request of an answer that takes several. */
interface Sent { left: boolean; out?: boolean; files?: number }
/** Who hears right before a try leaves, and when it did not leave after all. */
type Checks = Pick<TextInput, 'still' | 'unsent' | 'pictures'>;

export function llmGenerator(provider: LlmProvider, secrets: SecretStore, baseFetch?: Fetch): Generator {
  const host = new URL(provider.baseURL).host;
  const key = async (model: string, use?: KeyUse) => {
    // A model name is placed in a URL path by some providers.
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(model) || model.includes('..')) {
      throw new LumenError('invalid_model');
    }
    const apiKey = await secrets.get(provider.secret, use);
    if (!apiKey) throw new LumenError('key_missing');
    return apiKey;
  };
  /**
   * Asks right before every request whether it may still go: a key replaced or removed, or a model given up, while it
   * was prepared gets nothing. This is the only way out, so it also covers a request the SDK sends by itself, as it
   * does when Google ends a reply before it is complete. `sent` is shared by every try of one request.
   */
  function guard(apiKey: string, { still, unsent, pictures }: Checks, fetcher: Fetch, sent: Sent) {
    const guarded: { fetcher: Fetch; refusal?: LumenError } = {
      fetcher: async (request, init) => {
        try {
          if (!secrets.isCurrent(provider.secret, apiKey)) throw keyChanged();
          still?.();
        } catch (error) {
          // An earlier try left and may have cost money, so this is no longer "nothing was sent".
          guarded.refusal = sent.left ? new LumenError('reply_stopped', 409) : toProviderError(error);
          throw guarded.refusal;
        }
        if (holdsFile(pictures)) {
          // The person was told how often it goes at most. The SDK would ask for the rest of a reply without an end.
          if ((sent.files ?? 0) >= fileSends(provider.id)) throw guarded.refusal = new LumenError('file_sent_most', 502);
          sent.files = (sent.files ?? 0) + 1;
        }
        const [first, others] = [!sent.left, sent.out];
        sent.left = sent.out = true;
        try { return await fetcher(request, init); } catch (error) {
          if (error instanceof NotConnected) sent.out = others;
          if (first && error instanceof NotConnected) {
            sent.left = false;
            unsent?.();
          }
          throw error;
        }
      },
    };
    return guarded;
  }
  /** For a reply that comes whole. One that is already here was sent before, so it is only read. */
  const ordinary = (apiKey: string, input: Checks, fetcher: Fetch | undefined, sent: Sent) => {
    const pinned = pinnedFetch((target) => target === host, fetcher);
    return fetcher === baseFetch ? guard(apiKey, input, pinned, sent) : { fetcher: pinned, refusal: undefined };
  };
  const prepare = async (model: string) => {
    const apiKey = await key(model);
    return (input: GenerateInput) => send(apiKey, input);
  };
  /** A plain text answer, such as one about the user's records. */
  const prepareText = async (model: string, use?: KeyUse) => {
    const apiKey = await key(model, use);
    const ask = (input: TextInput, round?: Round) => input.onDelta ? streamAnswer(apiKey, model, input, input.onDelta, false, round?.sent, round) : wholeAnswer(apiKey, model, input, false, baseFetch, round?.sent, round);
    return (input: TextInput) => input.lookups ? answerInRounds(apiKey, input, input.lookups, (round, counted) => ask(counted, round),
      // Gemini at times ends without a word after its lookups.
      provider.id === 'google') : ask(input);
  };
  /**
   * `plainly` leaves out the longer reply, the lower effort and what helps a chat to be read again, for a model that
   * refuses them. A single request still says that nothing is to be kept, unless only that can have been refused.
   * A model that refuses to look things up answers from the records of the question. Later rounds hold what was looked
   * up, so they cannot be asked without it.
   */
  function answerRequest(apiKey: string, model: string, input: TextInput, plainly: boolean, round?: Round) {
    const options = input.onSummary ? summaryOptions(provider.id, model) : undefined;
    const effort = input.effort === 'low' && !options ? (input.answer || input.quick ? quickAnswer : lowEffort)(provider.id, model) : undefined;
    // The library has to know as well that OpenAI keeps nothing. Otherwise the next round only names an earlier reply, which is not there.
    const kept = round && provider.id === 'openai' ? { openai: { store: false } } : undefined;
    const room = replyTokens(model, input.maxOutputTokens, input.moreRoom);
    const plain = replyTokens('', input.maxOutputTokens);
    const more = room !== plain || effort !== undefined;
    const { system, messages, options: caching, fields }: CachedRequest = plainly
      // Without the tools it must not be told to use them.
      ? { system: input.lookups?.rules ? input.system.replace(`${input.lookups.rules}\n`, '') : input.system, messages: input.messages, ...(more && input.stable === undefined ? keptOnce(provider.id, model) : {}) }
      : cachedRequest(provider.id, model, input);
    /** Options of one provider side by side, as a chat can need some for its summary and some for its start. */
    const joined = (chosen: typeof caching) => [kept, caching].reduce<typeof caching>((all, more) => more
      ? { ...all, ...Object.fromEntries(Object.entries(more).map(([name, value]) => [name, { ...all?.[name], ...value }])) } : all, chosen);
    return {
      /** A model that refused wrote nothing, so asking it plainly costs nothing extra. Once is enough. */
      canAskPlainly: !plainly && (round ? round.first : more || caching !== undefined || fields !== undefined),
      request: (fetcher: Fetch) => ({
        model: provider.model(providerConnection(provider, apiKey, fetcher, fields), model),
        system,
        // The pictures belong to the question, so they stay behind its words, and what was looked up comes after them.
        messages: [...withPictures(messages, input.pictures), ...round?.before ?? []],
        ...(round && !plainly ? { tools: round.tools, toolChoice: round.choice } : {}),
        maxOutputTokens: plainly ? plain : room,
        providerOptions: joined(plainly ? options : effort ?? options),
        // A failed call is not repeated: every attempt can cost money.
        maxRetries: 0,
      }),
    };
  }
  /** A reply cut short can still be read by a person, but not by a program that needs all of it. */
  const checkReply = (input: TextInput, text: string, finishReason: string | undefined, raw: string | undefined) => {
    // A provider's filter broke the answer off. A model that politely declines ends in the ordinary way, and that is an answer.
    if (finishReason === 'content-filter' && (!text.trim() || (raw && raw !== 'stop'))) throw new LumenError('provider_filtered', 502);
    // Google and OpenAI name any other reason only for an answer that is not whole. Models behind AI Studio may have their own words for an ordinary end, but `error` is none.
    if (finishReason === 'error' || raw === 'error' || (finishReason === 'other' && raw && ['google', 'openai'].includes(provider.id))) throw new LumenError('provider_error', 502);
    if (finishReason === 'length' && (input.format || input.whole || !text.trim())) throw new LumenError('model_output_limit', 502);
    // Here rather than later, so that Usage shows an answer without words as a failure.
    if (input.onDelta && !text.trim()) throw new LumenError('generation_empty', 502);
  };
  /** Only documented user-facing summaries from these endpoints. Never relay raw reasoning blocks from other adapters. */
  function reportSummary(apiKey: string, model: string, input: TextInput, summary: string, reasoningTokens?: number) {
    if (!input.onSummary || !summaryOptions(provider.id, model)) return;
    if (!containsSecret(summary, apiKey)) input.onSummary(summary, reasoningTokens);
  }
  async function wholeAnswer(apiKey: string, model: string, input: TextInput, plainly = false, fetchOverride = baseFetch, sent: Sent = { left: false }, round?: Round): Promise<string> {
    const { request, canAskPlainly } = answerRequest(apiKey, model, input, plainly, round);
    const guarded = ordinary(apiKey, input, fetchOverride, sent);
    let ended: LanguageModelUsage | undefined;
    try {
      const result = await generateText({ ...request(guarded.fetcher), abortSignal: input.signal, onLanguageModelCallEnd: ({ usage }) => { ended = usage; } });
      input.onUsage?.(result.usage);
      if (containsSecret(result.text, apiKey)) throw new LumenError('provider_key_echoed', 502);
      if (round && result.finishReason === 'tool-calls') {
        round.calls = result.toolCalls.map(({ toolCallId: id, toolName: name, input: values }) => ({ id, name, input: values }));
        round.said = result.responseMessages;
      } else checkReply(input, result.text, result.finishReason, result.rawFinishReason);
      const summary = result.reasoningText ?? '';
      reportSummary(apiKey, model, input, summary, result.usage.outputTokenDetails?.reasoningTokens);
      if (summaryOptions(provider.id, model) && !containsSecret(summary, apiKey)) input.onThinking?.(summary, 'summary');
      return result.text;
    } catch (error) {
      const refusal = guarded.refusal ?? refusedFile(input, error);
      if (refusal) throw refusal;
      if (ended && ToolChoiceViolationError.isInstance(error)) input.onUsage?.(ended);
      if (canAskPlainly && APICallError.isInstance(error) && error.statusCode === 400) return wholeAnswer(apiKey, model, input, true, fetchOverride, sent, round);
      throw toProviderError(error);
    }
  }
  async function streamAnswer(apiKey: string, model: string, input: TextInput, onDelta: (text: string) => void, plainly = false, sent: Sent = { left: false }, round?: Round): Promise<string> {
    const { request, canAskPlainly } = answerRequest(apiKey, model, input, plainly, round);
    const refused = watchStreaming();
    const guarded = guard(apiKey, input, refused.fetcher, sent);
    const connection = endable(guarded.fetcher);
    const live = liveText(apiKey, onDelta);
    // Ends the paid call whenever the answer ends early, not only when the person stops it.
    const stop = new AbortController();
    let asked: number | undefined;
    let usage: LanguageModelUsage | undefined;
    let ended: LanguageModelUsage | undefined;
    let ending: string | undefined;
    let reason: string | undefined;
    let started = false;
    let noticed = false;
    const notice = () => { if (!noticed) input.onStart?.(); noticed = true; };
    let summary = '';
    let block: string | undefined;
    let thinking = input.onThinking && summaryOptions(provider.id, model)
      ? liveText(apiKey, (text) => input.onThinking?.(text, 'summary')) : undefined;
    /** A summary that holds the key ends there. The answer is checked on its own. */
    const think = (part?: string, gap?: string) => {
      try {
        if (part === undefined) thinking?.end();
        else thinking?.push(part, gap);
      } catch {
        thinking = undefined;
      }
    };
    let over = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = streamText({
        ...request(connection.fetcher),
        abortSignal: AbortSignal.any([input.signal, stop.signal]),
        include: { rawChunks: true },
        // The stream consumer translates errors before logging them.
        onError: () => {},
        onLanguageModelCallEnd: (call) => { ended = call.usage; },
      });
      for await (const part of result.fullStream) {
        if (part.type === 'error') {
          // The reply came whole and is paid for, though it was not what the request asked for.
          if (ToolChoiceViolationError.isInstance(part.error)) usage = ended;
          throw part.error;
        }
        if (part.type === 'tool-call') round?.calls.push({ id: part.toolCallId, name: part.toolName, input: part.input });
        if (part.type === 'tool-input-start' || part.type === 'tool-call') {
          if (!started) input.onStart?.();
          started = true;
        }
        if (part.type === 'raw') {
          asked = Math.max(asked ?? 0, questionTokens(part.rawValue) ?? 0) || undefined;
          over ||= endsAnswer(part.rawValue);
          clearTimeout(quiet);
          if (over) quiet = setTimeout(connection.end, QUIET_AFTER_END);
        }
        if (part.type === 'finish') {
          // A connection that closes early ends without the provider's own ending, and its counts are not final.
          if (part.finishReason === 'interrupted' || part.finishReason === 'error') continue;
          ending = part.finishReason;
          reason = part.rawFinishReason;
          usage = part.totalUsage;
        }
        // OpenAI and Anthropic say that thinking began also when they show none of it. Nothing is written by then.
        if (part.type === 'reasoning-start') notice();
        if ((part.type !== 'text-delta' && part.type !== 'reasoning-delta') || !part.text) continue;
        notice();
        started = true;
        if (part.type === 'text-delta') {
          live.push(part.text);
          continue;
        }
        summary += part.text;
        think(part.text, block === undefined || block === part.id ? '' : '\n\n');
        block = part.id;
      }
      input.signal.throwIfAborted();
      if (!ending) throw new LumenError('provider_error', 502);
      // A call that was cut off is not made.
      if (round && ending !== 'tool-calls') round.calls = [];
      if (round?.calls.length) round.said = await result.responseMessages;
    } catch (error) {
      // An ordinary reply that was kept still has to be read, over the connection of this same request.
      if (!refused.reply) stop.abort();
      // Asked again only when the server refused to stream, or refused the request, before the model wrote anything.
      const refusal = guarded.refusal ?? (started ? undefined : refusedFile(input, error));
      if (!input.signal.aborted && !started && !refusal) {
        const { reply, unsupported, rejected } = refused;
        if (reply || unsupported) return wholeAnswer(apiKey, model, input, plainly, reply ? async () => reply : baseFetch, sent, round);
        if (canAskPlainly && rejected) return streamAnswer(apiKey, model, input, onDelta, true, sent, round);
      }
      reportUsage();
      throw refusal ?? toProviderError(error);
    } finally {
      clearTimeout(quiet);
    }
    reportUsage();
    const text = live.end();
    if (!round?.calls.length) checkReply(input, text, ending, reason);
    think();
    reportSummary(apiKey, model, input, summary, usage?.outputTokenDetails?.reasoningTokens);
    return text;

    function reportUsage() {
      input.onUsage?.({ ...usage, inputTokens: usage?.inputTokens ?? asked });
    }
  }
  /** Notices a server that will not stream, and keeps the ordinary completion it may have sent instead. */
  function watchStreaming() {
    const seen: { fetcher: Fetch; reply?: Response; unsupported: boolean; rejected: boolean } = {
      unsupported: false,
      /** The request itself was turned down, so no model ran. An error inside a reply that began is not this. */
      rejected: false,
      fetcher: pinnedFetch((target) => target === host, async (request, init) => {
        const response = await (baseFetch ?? fetch)(request, init);
        seen.rejected = response.status === 400;
        seen.unsupported = streamingUnsupported(response.status) || (seen.rejected && await refusesStream(response));
        if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
          // A compatible server may return an ordinary completion even when asked to stream.
          seen.reply = response;
          throw new LumenError('provider_non_streaming', 502);
        }
        return response;
      }),
    };
    return seen;
  }
  /** Tuturuuu AI Studio passes on many models, each with its own limit, so it gets no extra room here. */
  const recordTokens = ({ model, count }: GenerateInput) =>
    replyTokens(provider.id === 'tuturuuu-ai' ? '' : model, Math.min(1_500 + count * 600, 16_000));
  /** Nobody continues a request for records. */
  const once = (apiKey: string, model: string, fetcher: Fetch) => {
    const { options, fields } = keptOnce(provider.id, model);
    return { model: provider.model(providerConnection(provider, apiKey, fetcher, fields), model), providerOptions: options };
  };
  async function send(apiKey: string, input: GenerateInput, fetchOverride = baseFetch, sent: Sent = { left: false }) {
    const guarded = ordinary(apiKey, input, fetchOverride, sent);
    try {
      const result = await generateText({
        ...once(apiKey, input.model, guarded.fetcher),
        system: instructions(input.locale),
        prompt: recordsPrompt(input),
        output: Output.object({ schema: outputSchema(input.fields) }),
        maxOutputTokens: recordTokens(input),
        // A failed call is not repeated: every attempt can cost money.
        maxRetries: 0,
        abortSignal: input.signal,
      });
      input.onUsage?.(result.usage);
      if (result.finishReason === 'length') throw new LumenError('model_output_limit', 502);
      // A reply that repeats the key is refused whole, before anything is stored.
      if (outputHoldsSecret(result.text, result.output, apiKey)) throw new LumenError('provider_key_echoed', 502);
      return result.output.records;
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error) && error.usage) input.onUsage?.(error.usage);
      throw guarded.refusal ?? toProviderError(error);
    }
  }
  async function stream(apiKey: string, input: GenerateInput, output: StreamRecords) {
    const refused = watchStreaming();
    const sent: Sent = { left: false };
    const guarded = guard(apiKey, input, refused.fetcher, sent);
    const extractor = new RecordExtractor();
    let accepted = false;
    let cut = false;
    try {
      const result = streamText({
        ...once(apiKey, input.model, guarded.fetcher),
        system: instructions(input.locale),
        prompt: recordsPrompt(input),
        output: Output.object({ schema: outputSchema(input.fields) }),
        maxOutputTokens: recordTokens(input),
        maxRetries: 0,
        abortSignal: input.signal,
        onFinish: ({ usage, finishReason }) => {
          cut = finishReason === 'length';
          input.onUsage?.(usage);
        },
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
      if (guarded.refusal) throw guarded.refusal;
      if (input.signal.aborted || accepted || (!refused.reply && !refused.unsupported)) throw toProviderError(error);
      const cached = refused.reply;
      // Reuse a successful response locally. Retry via the ordinary API only after
      // the server refused streaming at the HTTP layer, before any model output.
      output.reset();
      for (const record of await send(apiKey, input, cached ? async () => cached : baseFetch, sent)) output.add(record);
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
      } else if (cut) throw new LumenError('model_output_limit', 502);
    }
  }

  return {
    id: provider.id,
    label: provider.label,
    defaultModel: provider.defaultModel,
    ready: () => secrets.has(provider.secret),
    asking: () => keyAccess(secrets, provider.secret) === 'asking',
    waits: () => waitsForKey(secrets, provider.secret),
    keyRemoved: () => keyRemoved(secrets, provider.secret),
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
