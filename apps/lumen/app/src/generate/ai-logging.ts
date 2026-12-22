import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export type ReportUsage = (usage: TokenUsage) => void;

export const generationErrorCode = (error: unknown) =>
  error instanceof LumenError ? error.code : 'generation_failed';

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
  const usage: TokenUsage = {};
  const onUsage: ReportUsage = (reported) => {
    for (const key of ['inputTokens', 'outputTokens', 'totalTokens'] as const) {
      const count = reported[key];
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
        usage[key] = (usage[key] ?? 0) + count;
      }
    }
  };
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
    onComplete?.(usage, { durationMs, errorCode });
    logger?.log(errorCode ? 'error' : 'info', 'ai', event, errorCode ? 'AI request failed' : 'AI request completed', {
      ...model,
      latencyMs: durationMs,
      recordCount: recordCount(result),
      usage: Object.keys(usage).length ? usage : undefined,
      errorCode,
      ...(prompt ? logger.content(prompt) : {}),
    });
  }
}
