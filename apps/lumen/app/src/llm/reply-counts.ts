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
  const ended: Omit<TokenUsage, 'requests'>[] = [];
  const answered = () => ({ inputTokens: asked, outputTokens: added([google?.candidatesTokenCount, google?.thoughtsTokenCount]), cacheReadTokens: added([google?.cachedContentTokenCount]) });
  return {
    see(value: unknown) {
      const event = value as Event;
      // Counts without anything of a reply, right after a request ended, are still about that one.
      const late = event?.usageMetadata && !event.candidates?.length && asked === undefined && !google ? ended.pop() : undefined;
      asked = Math.max(asked ?? 0, late?.inputTokens ?? 0, questionTokens(event) ?? 0) || undefined;
      google = event?.usageMetadata ?? google;
      if (!late && event?.candidates?.[0]?.finishReason !== 'CONTINUATION') return;
      const { inputTokens, outputTokens = late?.outputTokens, cacheReadTokens = late?.cacheReadTokens } = answered();
      ended.push({ inputTokens, outputTokens, cacheReadTokens });
      asked = google = undefined;
    },
    /** `over`: every request that left came to its own end. */
    used(over: boolean): TokenUsage {
      const last = asked === undefined && !google ? [] : [answered()];
      const all = [...ended, ...last.map((request) => over ? request : { ...request, outputTokens: undefined, cacheReadTokens: undefined })];
      const sum = (key: 'inputTokens' | 'outputTokens' | 'cacheReadTokens') => added(all.map((request) => request[key]));
      return {
        inputTokens: sum('inputTokens'), cacheReadTokens: sum('cacheReadTokens'),
        outputTokens: over && all.every(({ outputTokens }) => outputTokens !== undefined) ? sum('outputTokens') : undefined,
        ...(all.length > 1 ? { requests: all } : {}),
      };
    },
  };
}
