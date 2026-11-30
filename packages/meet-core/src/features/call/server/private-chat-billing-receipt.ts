import 'server-only';
import {
  settleAiStudioRun,
  type SettleAiStudioRunInput,
} from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';

const failureSettlementSchema = z.object({
  actualCredits: z.number().min(0),
  providerCostUsd: z.number().min(0).optional(),
  inputTokens: z.number().int().min(0).optional(),
  outputTokens: z.number().int().min(0).optional(),
});

export function privateChatBillingRequestId(
  meetingId: string,
  userId: string,
  requestId: string
) {
  return `meet-private:${meetingId}:${userId}:${requestId}`;
}

/** Retain only billing numbers so a failed hold can be finalized on retry. */
export async function rememberPrivateChatFailedSettlement(
  requestId: string,
  settlement: SettleAiStudioRunInput
) {
  if (settlement.status !== 'failed') return;
  const billing = failureSettlementSchema.parse({
    actualCredits: settlement.actualCredits,
    providerCostUsd: settlement.providerCostUsd,
    inputTokens: settlement.inputTokens,
    outputTokens: settlement.outputTokens,
  });
  const db = await createAdminClient({ noCookie: true });
  const { error } = await db
    .schema('private')
    .from('ai_studio_runs')
    .update({
      metadata: {
        ...(typeof settlement.metadata === 'object' &&
        settlement.metadata !== null &&
        !Array.isArray(settlement.metadata)
          ? settlement.metadata
          : {}),
        meet_failed_settlement: billing,
      },
    })
    .eq('id', settlement.runId)
    .eq('request_id', requestId)
    .in('status', ['reserved', 'running']);
  if (error) throw new Error('Private Mira settlement reminder unavailable');
}

/** Reconcile only this requester's run after the room confirms a pending receipt. */
export async function isPrivateChatBillingFailureSettled(input: {
  userId: string;
  meetingId: string;
  workspaceId: string;
  requestId: string;
}) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .from('ai_studio_runs')
    .select('id, status, reserved_credits, metadata')
    .eq(
      'request_id',
      privateChatBillingRequestId(
        input.meetingId,
        input.userId,
        input.requestId
      )
    )
    .eq('actor_id', input.userId)
    .eq('ws_id', input.workspaceId)
    .eq('feature', 'chat')
    .maybeSingle();
  if (error || !data || data.status === 'succeeded') return false;
  if (data.status === 'failed' || data.status === 'aborted') return true;
  if (!['reserved', 'running'].includes(data.status)) return false;

  const metadata = z
    .object({
      meet_failed_settlement: failureSettlementSchema,
    })
    .safeParse(data.metadata);
  if (
    !metadata.success ||
    metadata.data.meet_failed_settlement.actualCredits > data.reserved_credits
  )
    return false;
  await settleAiStudioRun({
    runId: data.id,
    status: 'failed',
    errorClass: 'provider_failed',
    ...metadata.data.meet_failed_settlement,
  });
  return true;
}
