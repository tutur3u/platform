import 'server-only';

import type { measureMeetGeneration } from '@tuturuuu/ai/meetings/chat-generation-usage';
import type { SettleAiStudioRunInput } from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';
import { Effect } from '@tuturuuu/utils/effect';
import { z } from 'zod';
import { reconcileMeetChatRun } from './meet-chat-ledger';

const roomBillingIntentSchema = z.strictObject({
  runId: z.uuid(),
  status: z.enum(['succeeded', 'failed']),
  actualCredits: z.number().min(0),
  providerCostUsd: z.number().min(0).optional(),
  inputTokens: z.number().int().min(0).optional(),
  outputTokens: z.number().int().min(0).optional(),
  latencyMs: z.number().int().min(0).optional(),
  usageSource: z
    .enum(['provider', 'observed_partial', 'unpriced_partial', 'unavailable'])
    .optional(),
});

export type RoomBillingIntent = z.infer<typeof roomBillingIntentSchema>;
export type RoomBillingKey = {
  meetingId: string;
  messageId: string;
  requesterId: string;
  actorId: string;
  workspaceId: string;
};

export function roomBillingRequestId(key: RoomBillingKey) {
  return `meet-attendee:${key.meetingId}:${key.requesterId}:${key.messageId}`;
}

type MeetBillingKey = {
  requestId: string;
  workspaceId: string;
  actorId: string;
};
const SETTLEMENT_PROBE_MS = 1_500;
const settlementCapabilities = {
  meet_attendee_settlement_capability: 'attendee-settlement-v2',
  meet_private_settlement_capability: 'private-settlement-v1',
} as const;

async function meetChatRecoveryAvailable(
  name: keyof typeof settlementCapabilities
) {
  try {
    const db = (await createAdminClient({ noCookie: true })).schema('private');
    // The application deploys before the migration is reflected in PostgREST.
    const probe = db.rpc as unknown as (
      capability: keyof typeof settlementCapabilities
    ) => {
      abortSignal(signal: AbortSignal): PromiseLike<{
        data: unknown;
        error: unknown;
      }>;
    };
    const deadline = AbortSignal.timeout(SETTLEMENT_PROBE_MS);
    const { data, error } = await probe.call(db, name).abortSignal(deadline);
    if (deadline.aborted) return 'unavailable';
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error.code === 'PGRST202' || error.code === '42883')
    )
      return 'missing';
    return !error && data === settlementCapabilities[name]
      ? 'ready'
      : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export const roomChatRecoveryAvailable = async () =>
  (await meetChatRecoveryAvailable('meet_attendee_settlement_capability')) ===
  'ready';
export const privateChatRecoveryAvailable = () =>
  meetChatRecoveryAvailable('meet_private_settlement_capability');

type BillingMetadata = Record<string, Json | undefined>;

async function writeMeetBillingMetadata(
  key: MeetBillingKey,
  runId: string,
  metadata: BillingMetadata
) {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const { error, data } = await db
    .from('ai_studio_runs')
    .update({ metadata })
    .eq('id', runId)
    .eq('request_id', key.requestId)
    .eq('ws_id', key.workspaceId)
    .eq('actor_id', key.actorId)
    .eq('feature', 'chat')
    .in('status', ['reserved', 'running'])
    .is('metadata->meet_room_settlement', null)
    .select('id')
    .maybeSingle();
  if (error || !data)
    throw new Error('Room Mira settlement receipt unavailable');
}

const stepUsageSchema = z.strictObject({
  inputTokens: z.number().int().min(0).max(2_147_483_647),
  outputTokens: z.number().int().min(0).max(2_147_483_647),
  searchCount: z.number().int().min(0).max(2_147_483_647),
});

/** The sweep can price a complete observed prefix or charge an open step's hold. */
export function trackMeetChatBilling(
  key: MeetBillingKey,
  runId: string,
  initialMetadata: BillingMetadata
) {
  let metadata = initialMetadata;
  let dispatchUnconfirmed = false;
  let completedUsage: ReturnType<typeof measureMeetGeneration> | undefined;
  let writes = Promise.resolve();
  const write = (fields: BillingMetadata) => {
    const pending = writes.then(async () => {
      const next = { ...metadata, ...fields };
      await writeMeetBillingMetadata(key, runId, next);
      metadata = next;
    });
    writes = pending.catch(() => {});
    return pending;
  };
  return {
    beforeDispatch: async () => {
      dispatchUnconfirmed = true;
      await write({ provider_dispatched: true, meet_room_step_pending: true });
      dispatchUnconfirmed = false;
    },
    observe: async (
      { usage, searchCount }: ReturnType<typeof measureMeetGeneration>,
      stepPending = false
    ) => {
      if (
        !usage.available ||
        (key.requestId.startsWith('meet-private:') &&
          usage.inputTokens === 0 &&
          usage.outputTokens === 0 &&
          searchCount === 0)
      )
        return;
      const payload = stepUsageSchema.safeParse({
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        searchCount,
      });
      if (payload.success) {
        await write({
          meet_room_step_pending: stepPending,
          meet_room_observed_usage: payload.data,
        });
        completedUsage = { usage, searchCount, costUsd: null };
      }
    },
    // Only the trusted broker's no-charge result can close a dispatched
    // private step with zero usage. Provider-reported zero is still unknown.
    confirmRejectedWithoutCharge: async () => {
      const usage = {
        available: true as const,
        inputTokens: 0,
        outputTokens: 0,
      };
      await write({
        meet_room_step_pending: false,
        meet_room_observed_usage: {
          inputTokens: 0,
          outputTokens: 0,
          searchCount: 0,
        },
      });
      completedUsage = { usage, searchCount: 0, costUsd: null };
    },
    metadata: () => metadata,
    completedUsage: () =>
      metadata.meet_room_step_pending === false ? completedUsage : undefined,
    dispatchUnconfirmed: () => dispatchUnconfirmed,
  };
}

export function trackRoomChatBilling(
  key: RoomBillingKey,
  runId: string,
  metadata: BillingMetadata
) {
  return trackMeetChatBilling(
    { ...key, requestId: roomBillingRequestId(key) },
    runId,
    metadata
  );
}

export type RoomChatProviderBilling = Pick<
  ReturnType<typeof trackRoomChatBilling>,
  'beforeDispatch' | 'observe'
>;

/** The ledger keeps billing numbers only. A replay can settle credits but publish no room text. */
export async function stageMeetChatBilling(
  key: MeetBillingKey,
  settlement: SettleAiStudioRunInput
): Promise<RoomBillingIntent> {
  const metadata =
    settlement.metadata &&
    typeof settlement.metadata === 'object' &&
    !Array.isArray(settlement.metadata)
      ? settlement.metadata
      : {};
  const intent = roomBillingIntentSchema.parse({
    runId: settlement.runId,
    status: settlement.status,
    actualCredits: settlement.actualCredits,
    providerCostUsd: settlement.providerCostUsd,
    inputTokens: settlement.inputTokens,
    outputTokens: settlement.outputTokens,
    latencyMs: settlement.latencyMs,
    usageSource: metadata.usage_source,
  });
  await writeMeetBillingMetadata(key, intent.runId, {
    ...metadata,
    meet_room_settlement: intent,
  });
  return intent;
}

export function stageRoomChatBilling(
  key: RoomBillingKey,
  settlement: SettleAiStudioRunInput
) {
  return stageMeetChatBilling(
    { ...key, requestId: roomBillingRequestId(key) },
    settlement
  );
}

export async function readRoomChatBilling(
  key: RoomBillingKey
): Promise<RoomBillingIntent | undefined> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const { data, error } = await db
    .from('ai_studio_runs')
    .select('id, metadata')
    .eq('request_id', roomBillingRequestId(key))
    .eq('ws_id', key.workspaceId)
    .eq('actor_id', key.actorId)
    .eq('feature', 'chat')
    .maybeSingle();
  if (error) throw new Error('Room Mira settlement receipt unavailable');
  if (!data) return;
  const receipt = z
    .object({ meet_room_settlement: roomBillingIntentSchema.optional() })
    .safeParse(data.metadata);
  if (!receipt.success) throw new Error('Room Mira settlement receipt invalid');
  const intent = receipt.data.meet_room_settlement;
  if (intent && intent.runId !== data.id)
    throw new Error('Room Mira settlement receipt does not match its run');
  return intent;
}

export function reconcileRoomChatBilling(
  key: RoomBillingKey,
  intent: RoomBillingIntent
) {
  const { usageSource, ...settlement } = intent;
  return reconcileMeetChatRun(
    {
      workspaceId: key.workspaceId,
      actorId: key.actorId,
      requestId: roomBillingRequestId(key),
    },
    {
      ...settlement,
      ...(settlement.status === 'failed'
        ? { errorClass: 'provider_failed' }
        : {}),
      metadata: { usage_source: usageSource },
    }
  );
}

export async function finalizeRoomChatBilling(
  key: RoomBillingKey,
  settlement: SettleAiStudioRunInput
) {
  const intent = await Effect.runPromise(
    Effect.retry(
      Effect.tryPromise(() => stageRoomChatBilling(key, settlement)),
      { times: 2 }
    )
  ).catch(async (error: unknown) => {
    const existing = await readRoomChatBilling(key);
    if (existing?.runId !== settlement.runId) throw error;
    return existing;
  });
  return reconcileRoomChatBilling(key, intent);
}
