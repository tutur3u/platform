import { type LanguageModelUsage, streamText } from 'ai';
import type { DirectModel } from '../../src/llm/providers';

export interface Question { system: string; prompt: string; maxOutputTokens: number }

export interface Answer {
  /** What a person would read: hidden reasoning is taken out. */
  text: string;
  /** Why there is no answer to judge. */
  failed?: 'empty' | 'timeout' | 'cut';
  firstWordSeconds: number | null;
  tokensPerSecond: number | null;
  /** Billionths of a dollar, for a paid model whose service said what it counted. */
  cost?: number;
}

/** Something that would fail the next question too, so the test pauses and this question is asked again. */
export class Interrupted extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'Interrupted';
  }
}

/** Some open models write their reasoning into the answer itself. */
export function visibleText(raw: string): string {
  const start = raw.trimStart();
  if (start && '<think>'.startsWith(start)) return '';
  return raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').replace(/^[\s\S]*?<\/think>/, '');
}

/** How a whole answer ends. After anything else, such as a stream that just stops, words may be missing. */
export const FINISHED: readonly string[] = ['stop', 'length', 'content-filter'];

/** Fewer words or less time than this say nothing about speed. */
const LEAST_TOKENS = 50, LEAST_SECONDS = 0.25;

export interface Reading extends Answer {
  finish: string | undefined;
  usage: LanguageModelUsage | undefined;
  /** The service's own count, as it sent it. */
  counted: Record<string, unknown> | undefined;
  /** What the library reported instead of an answer. It can quote the request, so it is never shown. */
  error?: unknown;
}

/** Asks once, never again by itself, and times what comes back. */
export async function readAnswer(model: DirectModel, { system, prompt, maxOutputTokens }: Question, { temperature, providerOptions, timeoutMs, clock = () => performance.now() }: {
  temperature?: number; providerOptions?: Parameters<typeof streamText>[0]['providerOptions']; timeoutMs: number; clock?: () => number;
}): Promise<Reading> {
  const signal = AbortSignal.timeout(timeoutMs);
  const began = clock();
  let raw = '', first: number | undefined, last = began, finish: string | undefined, usage: LanguageModelUsage | undefined, counted: Record<string, unknown> | undefined, error: unknown, hidden = false;
  try {
    const { fullStream } = streamText({ model, system, prompt, maxOutputTokens, temperature, providerOptions, maxRetries: 0, abortSignal: signal, onError: () => {} });
    for await (const part of fullStream) {
      if (part.type === 'text-delta') {
        raw += part.text;
        last = clock();
        if (first === undefined && visibleText(raw).trim()) first = last;
      } else if (part.type === 'reasoning-delta') hidden = true;
      else if (part.type === 'finish-step') counted = part.usage.raw;
      else if (part.type === 'finish') ({ finishReason: finish, totalUsage: usage } = part);
      else if (part.type === 'error') error = part.error;
    }
  } catch (caught) {
    error = caught;
  }
  const text = visibleText(raw).trim();
  // The count of an answer that hid reasoning in its own text, or did not count it apart, is not the count of its words.
  const reasoning = usage?.outputTokenDetails.reasoningTokens;
  const tokens = text === raw.trim() && usage?.outputTokens && (reasoning !== undefined || !hidden) ? usage.outputTokens - (reasoning ?? 0) : 0;
  const seconds = first === undefined ? 0 : (last - first) / 1_000;
  return {
    text, finish, usage, counted, ...(error === undefined ? {} : { error }),
    ...(signal.aborted ? { failed: 'timeout' as const } : !FINISHED.includes(finish ?? '') || error !== undefined ? { failed: 'cut' as const } : !text ? { failed: 'empty' as const } : {}),
    firstWordSeconds: first === undefined ? null : (first - began) / 1_000,
    tokensPerSecond: tokens >= LEAST_TOKENS && seconds >= LEAST_SECONDS ? tokens / seconds : null,
  };
}
