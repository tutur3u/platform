import { getCloudflareContext } from '@opennextjs/cloudflare';
import type { MeetChatProgress } from '@tuturuuu/ai/meetings/chat';
import type { MeetAiRefusal } from '@tuturuuu/internal-api/meet-ai-refusal';

type AssistantProgress =
  | Exclude<MeetChatProgress, { type: 'tool_step' }>
  | (Extract<MeetChatProgress, { type: 'tool_step' }> & {
      refusal?: MeetAiRefusal;
    });

export type AssistantStream = {
  open: () => void;
  emit: (event: AssistantProgress) => void;
  signal: AbortSignal;
};

export async function streamAssistantResponse(
  request: Request,
  run: (stream?: AssistantStream) => Promise<Response>,
  audience: 'room' | 'private' = 'room',
  retain?: (work: Promise<void>) => void
) {
  if (!request.headers.get('accept')?.includes('application/x-ndjson'))
    return run();

  const context = retain
    ? undefined
    : await Promise.resolve()
        .then(() => getCloudflareContext({ async: true }))
        .catch(() => undefined);
  const keepAlive = retain ?? context?.ctx?.waitUntil?.bind(context.ctx);
  if (!keepAlive) return run();

  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const signal = AbortSignal.any([request.signal, cancelled.signal]);
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
    cancel(reason) {
      cancelled.abort(reason);
    },
  });

  return new Promise<Response>((resolve, reject) => {
    let opened = false;
    const abortResponse = () => {
      if (opened && !cancelled.signal.aborted) controller.error(signal.reason);
    };
    signal.addEventListener('abort', abortResponse, { once: true });
    let summary = '';
    let deliveredText = false;
    const emit = (event: unknown) => {
      if (!signal.aborted)
        controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
    };
    const stream: AssistantStream = {
      signal,
      open() {
        if (opened || signal.aborted) return;
        opened = true;
        resolve(
          new Response(body, {
            headers: {
              'Content-Type': 'application/x-ndjson',
              'Cache-Control': 'private, no-store',
            },
          })
        );
      },
      emit(event) {
        if (!opened) return;
        if (audience === 'private' && event.type === 'reasoning_summary')
          summary = (summary + event.summary).slice(0, 2000);
        if (audience === 'private' && event.type === 'token_delta') {
          deliveredText = true;
          emit(event);
        }
        if (event.type === 'tool_step') emit(event);
      },
    };
    let registered = false;
    const work = Promise.resolve()
      .then(async () => {
        if (!registered) return;
        const response = await run(stream);
        if (!opened) {
          resolve(response);
          return;
        }
        if (signal.aborted) return;
        const payload: unknown = await response.json();
        if (!response.ok && deliveredText) emit({ type: 'retract' });
        if (response.ok && summary)
          emit({ type: 'reasoning_summary', summary });
        emit({
          type: response.ok ? 'completion' : 'refusal',
          status: response.status,
          payload,
        });
        if (!signal.aborted) controller.close();
      })
      .catch((error: unknown) => {
        if (!opened) reject(error);
        else if (!signal.aborted) {
          // An error would drop queued events, so a failed turn ends with a
          // retraction of any shown text and a retryable refusal instead.
          console.error('Mira assistant stream failed', error);
          if (deliveredText) emit({ type: 'retract' });
          emit({
            type: 'refusal',
            status: 500,
            payload: { code: 'MIRA_SERVICE_UNAVAILABLE' },
          });
          controller.close();
        }
      })
      .finally(() => signal.removeEventListener('abort', abortResponse));
    try {
      keepAlive(work);
      registered = true;
    } catch {
      signal.removeEventListener('abort', abortResponse);
      resolve(run());
    }
  });
}
