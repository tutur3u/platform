import type { MeetChatProgress } from '@tuturuuu/ai/meetings/chat';

export function streamAssistantResponse(
  request: Request,
  run: (emit?: (event: MeetChatProgress) => void) => Promise<Response>
) {
  if (!request.headers.get('accept')?.includes('application/x-ndjson'))
    return run();

  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: unknown) => {
        if (!cancelled)
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
      };
      return run(emit)
        .then(async (response) => {
          if (cancelled) return;
          const payload: unknown = await response.json();
          emit({
            type: response.ok ? 'completion' : 'refusal',
            status: response.status,
            payload,
          });
          controller.close();
        })
        .catch((error: unknown) => {
          if (!cancelled) controller.error(error);
        });
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'private, no-store',
    },
  });
}
