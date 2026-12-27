import { extractJson, normaliseRecords } from './json-reply';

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
