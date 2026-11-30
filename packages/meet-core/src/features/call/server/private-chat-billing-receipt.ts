import 'server-only';
import {
  reconcileMeetChatRun,
  type MeetChatLedgerOutcome,
} from './meet-chat-ledger';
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
  const metadata =
    settlement.metadata &&
    typeof settlement.metadata === 'object' &&
    !Array.isArray(settlement.metadata)
      ? settlement.metadata
      : {};
  const db = await createAdminClient({ noCookie: true });
  const { error } = await db
    .schema('private')
    .from('ai_studio_runs')
    .update({
      metadata: {
        ...metadata,
        ...(metadata.meet_stream_settlement
          ? {
              meet_stream_settlement: {
                state: 'pending',
                recovery: 'reservation_expiry',
              },
            }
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

export type PrivateChatFinalizationState = MeetChatLedgerOutcome;

/** The room has sealed all candidate stages for this request. */
export async function releaseUnstagedPrivateChatHold(
  key: PrivateChatReceiptKey
): Promise<boolean> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const parent = privateChatBillingRequestId(
    key.meetingId,
    key.userId,
    key.requestId
  );
  const requestIds = [parent, `${parent}:attempt-0`, `${parent}:attempt-1`];
  // Request IDs are unique across payers. Cancellation also covers a
  // reservation that began under a different, formerly authorized payer.
  const { error: cancellationError } = await db.from('ai_studio_runs').upsert(
    requestIds.map((requestId) => ({
      request_id: requestId,
      idempotency_key: requestId,
      ws_id: key.workspaceId,
      actor_id: key.userId,
      feature: 'chat',
      model_id: 'unselected',
      status: 'aborted',
      error_class: 'private_chat_unstaged',
      metadata: { meetingId: key.meetingId },
      completed_at: new Date().toISOString(),
    })),
    { onConflict: 'request_id', ignoreDuplicates: true }
  );
  if (cancellationError) return false;

  const read = async () => {
    const { data, error } = await db
      .from('ai_studio_runs')
      .select('id, status, request_id, idempotency_key')
      .in('request_id', requestIds)
      .eq('actor_id', key.userId)
      .eq('feature', 'chat');
    return !error &&
      data?.length === requestIds.length &&
      data.every((run) => run.idempotency_key === run.request_id)
      ? data
      : null;
  };
  const terminal = ({ status }: { status: string }) =>
    status === 'failed' || status === 'aborted';
  const runs = await read();
  if (!runs || runs.some(({ status }) => status === 'succeeded')) return false;
  const active = runs.filter((run) => !terminal(run));
  if (!active.length) return true;
  await Promise.all(
    active.map(({ id }) =>
      settleAiStudioRun({
        runId: id,
        status: 'aborted',
        errorClass: 'private_chat_unstaged',
        actualCredits: 0,
      }).catch(() => undefined)
    )
  );
  return (await read())?.every(terminal) === true;
}

export function privateChatFinalization(
  settlement: SettleAiStudioRunInput,
  answer?: string,
  candidate?: PersonalChatFinalization['candidate']
) {
  const metadata = settlement.metadata;
  return personalChatFinalizationSchema.parse({
    runId: settlement.runId,
    ...(candidate ? { candidate } : {}),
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

export function reconcilePrivateChatFinalization(
  key: PrivateChatReceiptKey,
  intent: PersonalChatFinalization
): Promise<PrivateChatFinalizationState> {
  const parentRequest = privateChatBillingRequestId(
    key.meetingId,
    key.userId,
    key.requestId
  );
  return reconcileMeetChatRun(
    {
      requestId: intent.candidate
        ? `${parentRequest}:attempt-${intent.candidate.index}`
        : parentRequest,
      actorId: key.userId,
      workspaceId: intent.candidate?.payerWorkspaceId ?? key.workspaceId,
    },
    {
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
    }
  );
}
