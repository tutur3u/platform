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

export function streamAssistantResponse(
  request: Request,
  run: (stream?: AssistantStream) => Promise<Response>,
  audience: 'room' | 'private' = 'room'
) {
  if (!request.headers.get('accept')?.includes('application/x-ndjson'))
    return run();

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
    void run({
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
        if (event.type === 'token_delta') {
          deliveredText = true;
          emit(event);
        }
        if (event.type === 'tool_step') emit(event);
      },
    })
      .then(async (response) => {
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
        else if (!signal.aborted) controller.error(error);
      })
      .finally(() => signal.removeEventListener('abort', abortResponse));
  });
}
