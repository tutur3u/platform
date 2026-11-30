import 'server-only';

import type { SettleAiStudioRunInput } from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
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

/** The ledger keeps billing numbers only. A replay can settle credits but publish no room text. */
export async function stageRoomChatBilling(
  key: RoomBillingKey,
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
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const { error, data } = await db
    .from('ai_studio_runs')
    .update({ metadata: { ...metadata, meet_room_settlement: intent } })
    .eq('id', intent.runId)
    .eq('request_id', roomBillingRequestId(key))
    .eq('ws_id', key.workspaceId)
    .eq('actor_id', key.actorId)
    .eq('feature', 'chat')
    .in('status', ['reserved', 'running'])
    .select('id')
    .maybeSingle();
  if (error || !data)
    throw new Error('Room Mira settlement receipt unavailable');
  return intent;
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
    .in('status', ['reserved', 'running'])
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
  );
  return reconcileRoomChatBilling(key, intent);
}
