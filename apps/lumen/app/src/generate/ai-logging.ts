import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';
import { stoppedBeforeSending } from './chosen-model';

export interface TokenUsage {
  /** Everything the model was given, cached or not. */
  inputTokens?: number;
  /** The part of `inputTokens` the provider had kept from an earlier request, at a lower price. */
  cacheReadTokens?: number;
  /** The part of `inputTokens` it kept for the next request, which some charge more for. */
  cacheWriteTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** Each request by itself, when there were several: the price of a token can depend on how large its own request was. */
  requests?: Omit<TokenUsage, 'requests'>[];
}

/** What one reply says it used. The AI SDK puts the cached part of the input in its own place, already part of the input for every provider. */
export type ReportUsage = (usage: TokenUsage & { inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number } }) => void;

export const generationErrorCode = (error: unknown) =>
  error instanceof LumenError ? error.code : 'generation_failed';

/** Adds up what one request reports, which can take several tries. A count that nobody gave stays unknown. */
export function tokenCounter() {
  const usage: TokenUsage = {};
  const requests: NonNullable<TokenUsage['requests']> = [];
  const onUsage: ReportUsage = ({ inputTokenDetails: cached, requests: apart, ...counts }) => {
    const request: TokenUsage = {};
    const reported: TokenUsage = { ...counts, cacheReadTokens: counts.cacheReadTokens ?? cached?.cacheReadTokens, cacheWriteTokens: counts.cacheWriteTokens ?? cached?.cacheWriteTokens };
    for (const key of ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'totalTokens'] as const) {
      const count = reported[key];
      // Nothing cached is the ordinary case and says nothing.
      if (!count && key.startsWith('cache')) continue;
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
        usage[key] = (usage[key] ?? 0) + count;
        request[key] = count;
      }
    }
    if (Object.keys(request).length) requests.push(...(apart ?? [request]));
    if (requests.length > 1) usage.requests = requests;
  };
  return { usage, onUsage };
}

export async function logAiCall<T>(
  logger: Logger | undefined,
  event: 'generate' | 'ask',
  model: { provider: string; model: string },
  prompt: (() => string) | undefined,
  recordCount: (result?: T) => number,
  call: (onUsage: ReportUsage) => Promise<T>,
  onComplete?: (usage: TokenUsage, metrics: { durationMs: number; errorCode?: string }) => void
): Promise<T> {
  const started = performance.now();
  const { usage, onUsage } = tokenCounter();
  let result: T | undefined;
  let errorCode: string | undefined;
  try {
    result = await call(onUsage);
    return result;
  } catch (error) {
    errorCode = generationErrorCode(error);
    throw error;
  } finally {
    const durationMs = Math.round(performance.now() - started);
    const { requests: _, ...counts } = usage;
    // Nothing was sent, so there is nothing to count, unless an earlier try of the same request was answered.
    if (!errorCode || !stoppedBeforeSending(errorCode) || Object.keys(usage).length) onComplete?.(usage, { durationMs, errorCode });
    logger?.log(errorCode ? 'error' : 'info', 'ai', event, errorCode ? 'AI request failed' : 'AI request completed', {
      ...model,
      latencyMs: durationMs,
      recordCount: recordCount(result),
      usage: Object.keys(counts).length ? counts : undefined,
      errorCode,
      ...(prompt ? logger.content(prompt) : {}),
    });
  }
}
