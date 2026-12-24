import type { TokenUsage } from '../generate/ai-logging';

type Counts = Record<string, unknown> | null | undefined;
type Event = { usage?: Counts; usageMetadata?: Counts; message?: { usage?: Counts }; response?: { usage?: Counts }; candidates?: { finishReason?: unknown }[] } | null;

const added = (parts: unknown[]) => {
  const counts = parts.filter((count) => typeof count === 'number');
  return counts.length ? counts.reduce((sum, count) => sum + count, 0) : undefined;
};

/** The size of the question, from the provider's own events. */
function questionTokens(event: Event): number | undefined {
  const counts = event?.message?.usage ?? event?.response?.usage ?? event?.usageMetadata ?? event?.usage;
  return added([counts?.input_tokens ?? counts?.prompt_tokens ?? counts?.promptTokenCount, counts?.cache_creation_input_tokens, counts?.cache_read_input_tokens]);
}

/**
 * What a reply that ends early used, from the provider's own events. What was written by a request that was cut off is not
 * known exactly, so it stays unknown and is never priced as if it were complete. Google can end a request before the reply is
 * complete, and the SDK then sends another one for the rest, with the whole question. Each of them is paid for, so they are added up.
 */
export function replyCounts() {
  /** Of the request that is being answered. */
  let asked: number | undefined;
  let google: Counts;
  const ended: { input?: number; output?: number; cached?: number }[] = [];
  return {
    see(value: unknown) {
      const event = value as Event;
      asked = Math.max(asked ?? 0, questionTokens(event) ?? 0) || undefined;
      google = event?.usageMetadata ?? google;
      if (event?.candidates?.[0]?.finishReason !== 'CONTINUATION') return;
      ended.push({ input: asked, output: added([google?.candidatesTokenCount, google?.thoughtsTokenCount]), cached: added([google?.cachedContentTokenCount]) });
      asked = google = undefined;
    },
    /** `over`: every request that left came to its own end. */
    used(over: boolean): TokenUsage {
      const inputTokens = added([...ended.map(({ input }) => input), asked]);
      const outputTokens = over && ended.length && ended.every(({ output }) => output !== undefined) ? added(ended.map(({ output }) => output)) : undefined;
      return { inputTokens, outputTokens, cacheReadTokens: added(ended.map(({ cached }) => cached)) };
    },
  };
}
