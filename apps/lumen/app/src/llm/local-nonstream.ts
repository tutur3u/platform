import { LumenError } from '../errors';
import type { ReportUsage } from '../generate/ai-logging';
import type { Fetch } from '../net/pinned-fetch';
import { declined } from './local-errors';

const MAX_COMPLETION_BYTES = 4 * 1024 * 1024;

interface Completion {
  choices?: { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null };
}

/** Read a gateway's ordinary Chat Completion if it ignored the stream flag. */
export async function readCompletion(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new LumenError('generation_empty', 502);
  let bytes = 0;
  let json = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode()) as Completion | null;
      bytes += value.byteLength;
      if (bytes > MAX_COMPLETION_BYTES) throw new LumenError('generation_failed', 502);
      json += decoder.decode(value, { stream: true });
    }
  } catch {
    void reader.cancel().catch(() => {});
    throw new LumenError('generation_failed', 502);
  } finally {
    reader.releaseLock();
  }
}

/** Endings that say the reply is not whole. Servers have words of their own for an ordinary one. */
const NOT_WHOLE = ['length', 'content_filter', 'error'];
function read(reply: Completion | null) {
  const { message, finish_reason: ending } = reply?.choices?.[0] ?? {};
  const words = (value: unknown) => typeof value === 'string' ? value : '';
  return { text: words(message?.content), refusal: words(message?.refusal), ending: NOT_WHOLE.find((word) => word === ending) ?? 'stop' };
}

/** The words of an ordinary reply and how it ended. One that says itself that it failed or was declined ends as a stream does. */
export function completionReply(reply: Completion | null, report?: ReportUsage) {
  const usage = reply?.usage;
  if (usage) report?.({ inputTokens: usage.prompt_tokens, cacheReadTokens: usage.prompt_tokens_details?.cached_tokens, outputTokens: usage.completion_tokens, totalTokens: usage.total_tokens });
  const { text, refusal, ending } = read(reply);
  if (refusal) throw declined();
  if (ending === 'error') throw new LumenError('local_stopped', 502);
  return { text, ending };
}

/** TanStack AI collects an HTTP stream even in chat's stream:false mode. */
export function unstreamedChat(fetcher: Fetch = fetch): Fetch {
  return async (request, init) => {
    const options = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    if (options.stream !== true) return fetcher(request, init);
    options.stream = false;
    delete options.stream_options;
    const response = await fetcher(request, { ...init, body: JSON.stringify(options) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return response;
    const completion = await readCompletion(response);
    const chunk = (choices: unknown[], usage?: Completion['usage']) =>
      `data: ${JSON.stringify({ id: 'reply', model: options.model, choices, usage })}\n\n`;
    const { text, refusal, ending } = read(completion);
    const body = chunk([{ index: 0, delta: { role: 'assistant', content: text, ...(refusal ? { refusal } : {}) }, finish_reason: null }])
      + chunk([{ index: 0, delta: {}, finish_reason: ending }])
      + chunk([], completion?.usage) + 'data: [DONE]\n\n';
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  };
}
