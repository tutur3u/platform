import type { Fetch } from '../net/pinned-fetch';
import { localErrorCode } from './local-errors';

interface Asked {
  model: string;
  messages: { role: string; content: unknown }[];
  stream?: boolean;
  temperature?: number;
  top_p?: number;
  seed?: number;
  max_tokens?: number;
  reasoning_effort?: string;
  response_format?: { json_schema?: { schema?: unknown } };
}

interface Reply {
  message?: { content?: string; thinking?: string };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  /** The part of it that Ollama still had from an earlier question. */
  prompt_eval_cached_count?: number;
  eval_count?: number;
  error?: unknown;
}

const MAX_LINE = 1024 * 1024;
const THINK: Record<string, boolean | string> = { none: false, low: 'low', medium: 'medium', high: 'high', xhigh: 'high', minimal: 'low' };

const text = (content: unknown) => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((part: { text?: unknown }) => typeof part?.text === 'string' ? part.text : '').join('\n') : '';

/** Ollama takes pictures beside the words, and without the start that says what they are. */
const pictures = (content: unknown) => Array.isArray(content) ? content.flatMap((part: { image_url?: { url?: unknown } }) => {
  const url = part?.image_url?.url;
  return typeof url === 'string' && url.startsWith('data:') ? [url.slice(url.indexOf(',') + 1)] : [];
}) : [];

function native(asked: Asked, context: number, keep: string | undefined, think: boolean) {
  const { temperature, top_p, seed, max_tokens, reasoning_effort: effort } = asked;
  const options = Object.fromEntries(Object.entries({ num_ctx: context, temperature, top_p, seed, num_predict: max_tokens }).filter(([, value]) => value !== undefined));
  const level = think && effort !== undefined ? THINK[effort] : undefined;
  const format = asked.response_format?.json_schema?.schema;
  return {
    model: asked.model, stream: asked.stream === true, options,
    messages: asked.messages.map(({ role, content }) => ({ role: role === 'developer' ? 'system' : role, content: text(content), ...(pictures(content).length ? { images: pictures(content) } : {}) })),
    ...(level === undefined ? {} : { think: level }), ...(format ? { format } : {}), ...(keep ? { keep_alive: keep } : {}),
  };
}

const usageOf = ({ prompt_eval_count: read = 0, prompt_eval_cached_count: cached, eval_count: written = 0 }: Reply) =>
  ({ prompt_tokens: read, completion_tokens: written, total_tokens: read + written, ...(cached ? { prompt_tokens_details: { cached_tokens: cached } } : {}) });
const reason = (reply: Reply) => reply.done_reason === 'length' ? 'length' : 'stop';

/** Ollama's lines of JSON as the event stream the client library reads. */
function events(model: string) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let rest = '';
  const send = (controller: TransformStreamDefaultController<Uint8Array>, value: object | string) =>
    controller.enqueue(encoder.encode(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`));
  const line = (controller: TransformStreamDefaultController<Uint8Array>, value: string) => {
    if (!value.trim()) return;
    const reply = JSON.parse(value) as Reply;
    if (reply.error) { send(controller, { error: { message: String(reply.error).slice(0, 4_000) } }); return; }
    const chunk = (choices: object[], more = {}) => send(controller, { id: 'reply', object: 'chat.completion.chunk', created: 0, model, choices, ...more });
    const { content, thinking } = reply.message ?? {};
    if (content || thinking) chunk([{ index: 0, delta: { role: 'assistant', ...(content ? { content } : {}), ...(thinking ? { reasoning: thinking } : {}) }, finish_reason: null }]);
    if (!reply.done) return;
    chunk([{ index: 0, delta: {}, finish_reason: reason(reply) }]);
    chunk([], { usage: usageOf(reply) });
    send(controller, '[DONE]');
  };
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      rest += decoder.decode(bytes, { stream: true });
      const lines = rest.split('\n');
      rest = lines.pop()!;
      if (rest.length > MAX_LINE) throw new Error('The reply is not in lines');
      for (const item of lines) line(controller, item);
    },
    flush(controller) { line(controller, rest + decoder.decode()); },
  });
}

/**
 * Sends what the client library asks for to Ollama's own chat address, because its OpenAI-style one takes no
 * context length and would load the model again with Ollama's default. A server without that address gets the
 * request unchanged. `again` runs before a request goes out a second time, and what it throws ends it.
 */
export function ollamaChat(context: number, base: Fetch = fetch, keep?: string, again?: () => void): Fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.pathname.endsWith('/chat/completions') || typeof init?.body !== 'string') return base(input, init);
    const asked = JSON.parse(init.body) as Asked;
    const headers = new Headers(init.headers);
    headers.delete('content-length');
    const send = (think: boolean) => base(`${url.origin}/api/chat`, { ...init, headers, body: JSON.stringify(native(asked, context, keep, think)) });
    let response = await send(true);
    if (!response.ok) {
      const said = await response.text();
      // Not every model takes a thinking level. It then answers in its own way.
      if (response.status === 400 && THINK[asked.reasoning_effort ?? ''] && /think/i.test(said)) { again?.(); response = await send(false); }
      else if ((response.status === 404 || response.status === 405) && !localErrorCode(said)) { again?.(); return base(input, init); }
      else return new Response(said, { status: response.status });
      if (!response.ok) return response;
    }
    if (asked.stream && response.body) {
      return new Response(response.body.pipeThrough(events(asked.model)), { headers: { 'content-type': 'text/event-stream' } });
    }
    const reply = await response.json() as Reply;
    return Response.json({
      id: 'reply', object: 'chat.completion', created: 0, model: asked.model, usage: usageOf(reply),
      choices: [{ index: 0, message: { role: 'assistant', content: reply.message?.content ?? '' }, finish_reason: reason(reply) }],
    });
  };
}
