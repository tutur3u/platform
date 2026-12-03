import { MeetAiRefusalCode as Code } from '@tuturuuu/internal-api/meet-ai-refusal';
import type { RoomMiraVoiceEndReason } from '@tuturuuu/realtime/meet';
import { MIRA_WORKSPACE_UNAVAILABLE } from '../../features/live-assistant/workspace-acceptance';

const BILLING_REFUSALS: ReadonlySet<unknown> = new Set([
  Code.OutOfCredits,
  Code.ModelUnavailable,
  Code.RateLimited,
]);

/** A credit refusal from the Live billing reservation. */
function billingRefusal(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return BILLING_REFUSALS.has(code) ? code : undefined;
}

/**
 * Maps a room voice failure to the reason the room shows. Only these fixed
 * reasons and the error class leave the Durable Object, never its message.
 */
export function roomVoiceEndReason(error: unknown): RoomMiraVoiceEndReason {
  const refusal = billingRefusal(error);
  if (refusal) return refusal === Code.ModelUnavailable ? 'plan' : 'budget';
  const message = error instanceof Error ? error.message : '';
  if (message === MIRA_WORKSPACE_UNAVAILABLE) return 'plan';
  if (/payer|workspace[_ ]key|live_billing/i.test(message)) return 'payer';
  if (/provider|setup expired|room voice ended/i.test(message))
    return 'provider';
  if (/adapter|publication|track/i.test(message)) return 'connect';
  return 'failed';
}

/** A provider or media abort, by its internal abort label. */
export function roomVoiceAbortReason(label: string): RoomMiraVoiceEndReason {
  if (label.startsWith('provider_')) return 'provider';
  if (/socket|adapter|media|turn_push|turn_drop/.test(label)) return 'connect';
  return 'failed';
}

export function roomVoiceErrorClass(error: unknown) {
  const refusal = billingRefusal(error);
  if (refusal) return `LiveBillingRefusal:${String(refusal)}`;
  return error instanceof Error ? error.constructor.name : typeof error;
}

/** A session that may not continue: operator stop, expiry or silence. */
export function roomVoiceLapse(
  allowed: boolean,
  expired: boolean,
  idle: boolean
): RoomMiraVoiceEndReason | undefined {
  if (!allowed) return 'plan';
  if (expired) return 'expired';
  if (idle) return 'idle';
  return undefined;
}
