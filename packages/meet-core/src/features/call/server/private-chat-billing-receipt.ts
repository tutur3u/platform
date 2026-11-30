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
import { stageMeetChatBilling } from './room-chat-billing-receipt';

const failureSettlementSchema = z.object({
  actualCredits: z.number().min(0),
  providerCostUsd: z.number().min(0).optional(),
  inputTokens: z.number().int().min(0).optional(),
  outputTokens: z.number().int().min(0).optional(),
});

export function privateChatBillingRequestId(
  meetingId: string,
  userId: string,
  requestId: string,
  attempt = 0
) {
  return `meet-private:${meetingId}:${userId}:${requestId}${attempt ? `:retry-${attempt}` : ''}`;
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
export async function isPrivateChatLedgerTerminal(input: {
  userId: string;
  meetingId: string;
  workspaceId: string;
  requestId: string;
  attempt?: number;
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
        input.requestId,
        input.attempt
      )
    )
    .eq('actor_id', input.userId)
    .eq('ws_id', input.workspaceId)
    .eq('feature', 'chat')
    .maybeSingle();
  if (error || !data) return false;
  if (terminalRun(data.status)) return true;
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

const terminalRun = (status: string) =>
  status === 'succeeded' || status === 'failed' || status === 'aborted';

export async function confirmPrivateChatCharge(input: {
  runId?: string;
  requestId: string;
  userId: string;
  workspaceId: string;
}): Promise<'charged' | 'uncharged' | 'pending'> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const query = db
    .from('ai_studio_runs')
    .select('status, billed_credits')
    .eq('request_id', input.requestId)
    .eq('actor_id', input.userId)
    .eq('ws_id', input.workspaceId)
    .eq('feature', 'chat');
  const { data, error } = await (
    input.runId ? query.eq('id', input.runId) : query
  ).maybeSingle();
  if (error || !data || !terminalRun(data.status)) return 'pending';
  return Number(data.billed_credits) > 0 ? 'charged' : 'uncharged';
}

type PrivateChatReceiptKey = {
  userId: string;
  meetingId: string;
  workspaceId: string;
  requestId: string;
  attempt?: number;
};

export type PrivateChatFinalizationState = MeetChatLedgerOutcome;

/** The room has sealed all candidate stages for this request. */
export async function releaseUnstagedPrivateChatHold(
  key: PrivateChatReceiptKey
): Promise<'pending' | 'terminal' | 'reclaim'> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const parent = privateChatBillingRequestId(
    key.meetingId,
    key.userId,
    key.requestId,
    key.attempt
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

export async function reconcilePrivateChatFinalization(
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
  };
  return reconcileMeetChatRun(
    scope,
    settlement,
    async () => {
      await stageMeetChatBilling(scope, settlement);
    },
    true
  );
}
