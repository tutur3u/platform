import { MeetAiRefusalCode as Code } from '@tuturuuu/internal-api/meet-ai-refusal';
import type { GeminiLiveUsageSnapshot } from '@tuturuuu/internal-api';
import {
  type LiveSessionClaims,
  MEET_LIVE_MODEL,
} from '../../features/live-assistant/contracts';
import { type LiveEnvironment, liveDatabase } from './storage';
import { EMPTY_GEMINI_LIVE_USAGE } from './usage';

export class LiveBillingRefusal extends Error {
  constructor(
    readonly code:
      | typeof Code.OutOfCredits
      | typeof Code.ModelUnavailable
      | typeof Code.RateLimited
  ) {
    super(code);
  }
}

export type LiveBillingState = {
  id: string;
  sequence: number;
  usage: GeminiLiveUsageSnapshot;
  costUsd: number;
  incomplete: boolean;
  previousCostUsd?: number;
  openedAt?: number;
  pendingSettlement?: boolean;
  settlementComplete?: boolean;
  pendingShareFinish?: string;
};
export async function beginLiveBilling(
  env: LiveEnvironment,
  claims: LiveSessionClaims,
  previousCostUsd = 0,
  accessWorkspaceId = claims.billingWorkspaceId
): Promise<LiveBillingState> {
  if (
    claims.app &&
    claims.mode !== 'room' &&
    claims.billingWorkspaceId !== accessWorkspaceId
  )
    throw new Error('live_billing_workspace_mismatch');
  const rows = await liveDatabase<
    Array<{ success: boolean; live_session_id?: string; error_code?: string }>
  >(
    env,
    claims.app
      ? 'rpc/begin_meeting_ai_live_session'
      : 'rpc/begin_ai_live_session',
    {
      method: 'POST',
      schema: 'private',
      body: {
        p_access_ws_id: accessWorkspaceId,
        p_billing_ws_id: claims.billingWorkspaceId,
        p_expires_at: new Date(Date.now() + 9 * 60_000).toISOString(),
        p_model_id: MEET_LIVE_MODEL,
        p_user_id: claims.ownerId,
        ...(claims.app
          ? { p_app: claims.app, p_meeting_id: claims.meetingId }
          : {}),
      },
    }
  );
  const billing = rows[0];
  if (!billing?.success || !billing.live_session_id) {
    switch (billing?.error_code) {
      case 'CREDITS_EXHAUSTED':
      case 'INSUFFICIENT_CREDITS':
        throw new LiveBillingRefusal(Code.OutOfCredits);
      case 'MODEL_NOT_ALLOWED':
      case 'PRICING_UNAVAILABLE':
        throw new LiveBillingRefusal(Code.ModelUnavailable);
      case 'DAILY_LIMIT_REACHED':
      case 'RATE_LIMIT_EXCEEDED':
        throw new LiveBillingRefusal(Code.RateLimited);
      default:
        throw new Error('live_billing_failed');
    }
  }
  return {
    id: billing.live_session_id,
    sequence: 0,
    usage: { ...EMPTY_GEMINI_LIVE_USAGE },
    costUsd: previousCostUsd,
    previousCostUsd,
    openedAt: Date.now(),
    incomplete: true,
  };
}
export async function settleLiveBilling(
  env: LiveEnvironment,
  claims: LiveSessionClaims,
  state: LiveBillingState,
  close: boolean
) {
  const sequence = state.sequence + 1;
  const rows = await liveDatabase<
    Array<{
      success: boolean;
      provider_cost_usd?: number;
      closed?: boolean;
      remaining_reserved_credits?: number;
    }>
  >(env, 'rpc/settle_ai_live_session', {
    method: 'POST',
    schema: 'private',
    body: {
      p_close: close,
      p_live_session_id: state.id,
      p_sequence: sequence,
      // The closing settlement stores p_usage in the reservation and credit
      // transaction metadata, so a coverage gap stays on the durable record.
      p_usage: state.incomplete
        ? { ...state.usage, incomplete: true }
        : state.usage,
      p_user_id: claims.ownerId,
    },
  });
  const row = rows[0];
  if (!row?.success) throw new Error('live_settlement_failed');
  return {
    ...state,
    sequence,
    costUsd:
      row.provider_cost_usd === undefined
        ? state.costUsd
        : (state.previousCostUsd ?? 0) + Number(row.provider_cost_usd),
    closed: row.closed === true,
    settlementComplete: row.closed === true,
    exhausted: Number(row.remaining_reserved_credits ?? 0) <= 0,
    renew:
      Number(row.remaining_reserved_credits ?? 0) <= 300 ||
      Date.now() - (state.openedAt ?? 0) >= 8 * 60_000,
  };
}
