import type { MeetGenerationStep } from '@tuturuuu/ai/meetings/chat-generation-usage';

const MAX_EVENT_CHARS = 256_000;

/** Track metering fields without retaining the generated response. */
export function observeRoomMiraSse() {
  const decoder = new TextDecoder();
  let pending = '';
  let usageMetadata: unknown;
  let groundingMetadata: unknown;
  return {
    push(chunk: Uint8Array) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split('\n');
      pending = (lines.pop() ?? '').slice(-MAX_EVENT_CHARS);
      for (const line of lines) {
        if (!line.startsWith('data: ') || line.length > MAX_EVENT_CHARS)
          continue;
        try {
          const event = JSON.parse(line.slice(6)) as {
            usageMetadata?: unknown;
            candidates?: Array<{ groundingMetadata?: unknown }>;
          };
          usageMetadata = event.usageMetadata ?? usageMetadata;
          groundingMetadata =
            event.candidates?.[0]?.groundingMetadata ?? groundingMetadata;
        } catch {
          // Missing usage is settled against the reservation.
        }
      }
    },
    step(): MeetGenerationStep {
      return {
        providerMetadata: { google: { usageMetadata, groundingMetadata } },
      };
    },
  };
}
