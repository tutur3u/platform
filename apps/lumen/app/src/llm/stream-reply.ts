import { extractJson, normaliseRecords } from './json-reply';
import type { LocalReply } from './local-fetch';

export function replyRecords(text: string): unknown[] {
  const reply = normaliseRecords(extractJson(text)) as { records?: unknown } | null | undefined;
  return Array.isArray(reply?.records) ? reply.records : [];
}

/** The endpoint explicitly declined this request format before producing a completion. */
export const streamingUnsupported = (status: number) => status === 405 || status === 415 || status === 501;

/** Passes a streamed reply on unchanged and says when the model's first token, thinking included, arrives. */
export function noticeStart(response: Response, started: () => void): Response {
  if (!response.ok || !response.body) return response;
  const decoder = new TextDecoder();
  let seen: string | undefined = '';
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (seen !== undefined) {
        seen = (seen + decoder.decode(chunk, { stream: true })).slice(-4_000);
        if (/"(?:content|reasoning|reasoning_content|thinking)"\s*:\s*"[^"]/.test(seen)) {
          seen = undefined;
          started();
        }
      }
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, { status: response.status, headers: response.headers });
}

/**
 * Passes a streamed reply on unchanged and keeps how it ended. The library does not always say: it leaves out that a
 * model declined, and for records it calls every ending but one an ordinary one.
 */
export function noticeEnding(response: Response, reply: LocalReply): Response {
  if (!response.ok || !response.body) return response;
  const decoder = new TextDecoder();
  let rest = '';
  const see = (line: string) => {
    // Most pieces hold only words.
    if (!line.startsWith('data:') || !/"(?:finish_reason|refusal)"\s*:\s*"/.test(line)) return;
    try {
      const choice = (JSON.parse(line.slice(5)) as { choices?: { delta?: { refusal?: unknown }; finish_reason?: unknown }[] }).choices?.[0];
      if (typeof choice?.finish_reason === 'string') reply.ending = choice.finish_reason;
      if (choice?.delta?.refusal) reply.declined = true;
    } catch { /* The library says that it cannot be read. */ }
  };
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop()!;
      lines.forEach(see);
      controller.enqueue(chunk);
    },
    flush() { see(rest + decoder.decode()); },
  }));
  return new Response(body, { status: response.status, headers: response.headers });
}
