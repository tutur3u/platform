import 'server-only';
import {
  reconcileMeetChatRun,
  type MeetChatLedgerOutcome,
} from './meet-chat-ledger';
import type { SettleAiStudioRunInput } from '@tuturuuu/ai/studio/metering';
import {
  type PersonalChatFinalization,
  personalChatFinalizationSchema,
} from '@tuturuuu/realtime/meet/personal-chat-finalization';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import {
  isMeetWorkspaceKeyRun,
  settleMeetAiRun,
} from '../../live-assistant/server/meet-workspace-key-metering';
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
  const parent = privateChatBillingRequestId(
    input.meetingId,
    input.userId,
    input.requestId,
    input.attempt
  );
  const { data: runs, error } = await db
    .schema('private')
    .from('ai_studio_runs')
    .select(
      'id, status, request_id, reserved_credits, billed_credits, metadata'
    )
    .in('request_id', privateChatCandidateRequestIds(parent))
    .eq('actor_id', input.userId)
    .eq('feature', 'chat');
  if (error || !runs?.length) return false;
  const active = runs.filter((run) =>
    ['reserved', 'running'].includes(run.status)
  );
  if (!active.length)
    return runs.some(
      (run) =>
        terminalRun(run.status) &&
        (run.status !== 'failed' ||
          Number(run.billed_credits) > 0 ||
          run.request_id !== `${parent}:attempt-0`)
    );
  if (active.length !== 1) return false;
  const data = active[0];
  if (!data) return false;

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
  await settleMeetAiRun(
    {
      runId: data.id,
      status: 'failed',
      errorClass: 'provider_failed',
      ...metadata.data.meet_failed_settlement,
    },
    isMeetWorkspaceKeyRun(data.metadata)
  );
  return true;
}

const terminalRun = (status: string) =>
  status === 'succeeded' || status === 'failed' || status === 'aborted';

function privateChatCandidateRequestIds(parent: string) {
  return [parent, `${parent}:attempt-0`, `${parent}:attempt-1`];
}

export async function confirmPrivateChatCharge(input: {
  runId?: string;
  requestId: string;
  userId: string;
  workspaceId: string;
  replay?: true;
}): Promise<'charged' | 'uncharged' | 'pending'> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const scoped = db
    .from('ai_studio_runs')
    .select('status, billed_credits, metadata')
    .eq('actor_id', input.userId)
    .eq('feature', 'chat');

  if (input.replay) {
    // Router IDs are globally unique and contain the trusted meeting, actor,
    // request and retry. The original authorized payer can differ from the host.
    const { data, error } = await scoped.in(
      'request_id',
      privateChatCandidateRequestIds(input.requestId)
    );
    if (error || !data?.length) return 'pending';
    if (
      data.some(
        (run) =>
          terminalRun(run.status) &&
          (Number(run.billed_credits) > 0 ||
            (run.status === 'succeeded' &&
              isMeetWorkspaceKeyRun(run.metadata ?? null)))
      )
    )
      return 'charged';
    return data.every((run) => terminalRun(run.status))
      ? 'uncharged'
      : 'pending';
  }

  const query = scoped
    .eq('request_id', input.requestId)
    .eq('ws_id', input.workspaceId);
  const { data, error } = await (
    input.runId ? query.eq('id', input.runId) : query
  ).maybeSingle();
  if (error || !data || !terminalRun(data.status)) return 'pending';
  if (
    data.status === 'succeeded' &&
    isMeetWorkspaceKeyRun(data.metadata ?? null)
  )
    return 'charged';
  if (data.billed_credits === 0) return 'uncharged';
  return Number(data.billed_credits) > 0 ? 'charged' : 'pending';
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
  const requestIds = privateChatCandidateRequestIds(parent);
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
  if (cancellationError) return 'pending';
  const { data, error } = await db
    .from('ai_studio_runs')
    .select('status, request_id, idempotency_key, error_class')
    .in('request_id', requestIds)
    .eq('actor_id', key.userId)
    .eq('feature', 'chat');
  // The SQL tombstones fence all stale candidates before rotating the room
  // attempt. An active candidate must keep its hold for expiry recovery.
  if (
    error ||
    !data ||
    data.length !== requestIds.length ||
    data.some(
      (run) =>
        run.idempotency_key !== run.request_id || !terminalRun(run.status)
    )
  )
    return 'pending';
  return data.every(
    (run) =>
      run.status === 'aborted' && run.error_class === 'private_chat_unstaged'
  )
    ? 'reclaim'
    : 'terminal';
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
    key.requestId,
    key.attempt
  );
  const scope = {
    requestId: intent.candidate
      ? `${parentRequest}:attempt-${intent.candidate.index}`
      : parentRequest,
    actorId: key.userId,
    workspaceId: intent.candidate?.payerWorkspaceId ?? key.workspaceId,
  };
  const settlement = {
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
  };
  return reconcileMeetChatRun(
    scope,
    settlement,
    async (existing) => {
      await stageMeetChatBilling(scope, {
        ...settlement,
        metadata: { ...existing, ...settlement.metadata },
      });
    },
    true
  );
}
