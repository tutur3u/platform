import { LumenError } from '../errors';
import type { ReportUsage } from '../generate/ai-logging';
import type { Fetch } from '../net/pinned-fetch';

const MAX_COMPLETION_BYTES = 4 * 1024 * 1024;

interface Completion {
  choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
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

const failed = (reply: Completion | null) => reply?.choices?.[0]?.finish_reason === 'error';
const contentOf = (reply: Completion | null) => {
  const content = reply?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
};

export function completionText(reply: Completion | null, report?: ReportUsage) {
  const usage = reply?.usage;
  if (usage) report?.({ inputTokens: usage.prompt_tokens, cacheReadTokens: usage.prompt_tokens_details?.cached_tokens, outputTokens: usage.completion_tokens, totalTokens: usage.total_tokens });
  // The server says itself that the reply is not whole. A stream that ends like this fails the same way.
  if (failed(reply)) throw new LumenError('local_stopped', 502);
  return contentOf(reply);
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
    const text = contentOf(completion);
    const body = chunk([{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }])
      + chunk([{ index: 0, delta: {}, finish_reason: failed(completion) ? 'error' : 'stop' }])
      + chunk([], completion?.usage) + 'data: [DONE]\n\n';
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  };
}
