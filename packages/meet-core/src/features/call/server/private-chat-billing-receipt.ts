import 'server-only';
import {
  settleAiStudioRun,
  type SettleAiStudioRunInput,
} from '@tuturuuu/ai/studio/metering';
import {
  type PersonalChatFinalization,
  personalChatFinalizationSchema,
} from '@tuturuuu/realtime/meet/personal-chat-finalization';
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

type PrivateChatReceiptKey = {
  userId: string;
  meetingId: string;
  workspaceId: string;
  requestId: string;
};

export type PrivateChatFinalizationState = 'succeeded' | 'failed' | 'pending';

/** The room has sealed staging for this receipt, so no verified answer exists. */
export async function releaseUnstagedPrivateChatHold(
  key: PrivateChatReceiptKey
): Promise<boolean> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const requestId = privateChatBillingRequestId(
    key.meetingId,
    key.userId,
    key.requestId
  );
  // A late reservation uses the same unique request and idempotency keys.
  // If the reservation wins the insert, the scoped read below finds its hold.
  // If cancellation wins, a racing reservation transaction rolls back.
  const { error: cancellationError } = await db.from('ai_studio_runs').upsert(
    {
      request_id: requestId,
      idempotency_key: requestId,
      ws_id: key.workspaceId,
      actor_id: key.userId,
      feature: 'chat',
      model_id: 'unselected',
      status: 'aborted',
      error_class: 'private_chat_unstaged',
      completed_at: new Date().toISOString(),
    },
    { onConflict: 'request_id', ignoreDuplicates: true }
  );
  if (cancellationError) return false;
  const read = async () => {
    const { data, error } = await db
      .from('ai_studio_runs')
      .select('id, status')
      .eq('request_id', requestId)
      .eq('ws_id', key.workspaceId)
      .eq('actor_id', key.userId)
      .eq('feature', 'chat')
      .maybeSingle();
    return error ? null : data;
  };
  const current = await read();
  if (current?.status === 'aborted' || current?.status === 'failed')
    return true;
  if (!current || !['reserved', 'running'].includes(current.status))
    return false;
  await settleAiStudioRun({
    runId: current.id,
    status: 'aborted',
    errorClass: 'private_chat_unstaged',
    actualCredits: 0,
  }).catch(() => undefined);
  const settled = await read();
  return settled?.status === 'aborted' || settled?.status === 'failed';
}

export function privateChatFinalization(
  settlement: SettleAiStudioRunInput,
  answer?: string
) {
  const metadata = settlement.metadata;
  return personalChatFinalizationSchema.parse({
    runId: settlement.runId,
    status: settlement.status,
    actualCredits: settlement.actualCredits,
    providerCostUsd: settlement.providerCostUsd,
    inputTokens: settlement.inputTokens,
    outputTokens: settlement.outputTokens,
    latencyMs: settlement.latencyMs,
    searchCount:
      metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? metadata.search_count
        : undefined,
    usageSource:
      metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? metadata.usage_source
        : undefined,
    ...(settlement.status === 'succeeded' ? { answer } : {}),
  });
}

function confirmedState(
  status: string | undefined,
  intent: PersonalChatFinalization
): PrivateChatFinalizationState {
  if (status === 'failed' || status === 'aborted') return 'failed';
  return status === 'succeeded' && intent.status === 'succeeded'
    ? 'succeeded'
    : 'pending';
}

/** A lost settlement response can be distinguished from a missing commit. */
export async function reconcilePrivateChatFinalization(
  key: PrivateChatReceiptKey,
  intent: PersonalChatFinalization
): Promise<PrivateChatFinalizationState> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const read = async () => {
    const { data, error } = await db
      .from('ai_studio_runs')
      .select('status, reserved_credits')
      .eq('id', intent.runId)
      .eq(
        'request_id',
        privateChatBillingRequestId(key.meetingId, key.userId, key.requestId)
      )
      .eq('ws_id', key.workspaceId)
      .eq('actor_id', key.userId)
      .eq('feature', 'chat')
      .maybeSingle();
    return error ? null : data;
  };

  const current = await read();
  const terminal = confirmedState(current?.status, intent);
  if (terminal !== 'pending') return terminal;
  if (
    !current ||
    !['reserved', 'running'].includes(current.status) ||
    intent.actualCredits > current.reserved_credits
  )
    return 'pending';

  await settleAiStudioRun({
    runId: intent.runId,
    status: intent.status,
    actualCredits: intent.actualCredits,
    providerCostUsd: intent.providerCostUsd,
    inputTokens: intent.inputTokens,
    outputTokens: intent.outputTokens,
    latencyMs: intent.latencyMs,
    ...(intent.status === 'failed' ? { errorClass: 'provider_failed' } : {}),
    metadata: {
      usage_source: intent.usageSource,
      ...(intent.searchCount !== undefined
        ? { search_count: intent.searchCount }
        : {}),
    },
  }).catch(() => undefined);
  return confirmedState((await read())?.status, intent);
}
