import 'server-only';

import type { SettleAiStudioRunInput } from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';
import {
  isMeetWorkspaceKeyRun,
  settleMeetAiRun,
} from '../../live-assistant/server/meet-workspace-key-metering';

type MeetChatLedgerScope = {
  workspaceId: string;
  actorId: string;
  requestId: string;
};

export type MeetChatLedgerOutcome = 'succeeded' | 'failed' | 'pending';

function terminalOutcome(
  status: string | undefined,
  intended: SettleAiStudioRunInput['status']
): MeetChatLedgerOutcome {
  if (status === 'failed' || status === 'aborted') return 'failed';
  return status === 'succeeded' && intended === 'succeeded'
    ? 'succeeded'
    : 'pending';
}

/** Reconcile a known run without charging a different requester or workspace. */
export async function reconcileMeetChatRun(
  scope: MeetChatLedgerScope,
  settlement: SettleAiStudioRunInput,
  stage?: (existingMetadata: Record<string, Json | undefined>) => Promise<void>,
  recoverChargedAnswer = false
): Promise<MeetChatLedgerOutcome> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const read = async () => {
    const { data, error } = await db
      .from('ai_studio_runs')
      .select('status, reserved_credits, billed_credits, metadata')
      .eq('id', settlement.runId)
      .eq('request_id', scope.requestId)
      .eq('ws_id', scope.workspaceId)
      .eq('actor_id', scope.actorId)
      .eq('feature', 'chat')
      .maybeSingle();
    return error ? null : data;
  };
  const outcome = (row: Awaited<ReturnType<typeof read>>) => {
    if (
      recoverChargedAnswer &&
      settlement.status === 'succeeded' &&
      (row?.status === 'succeeded' || row?.status === 'failed')
    )
      return isMeetWorkspaceKeyRun(row.metadata ?? null)
        ? row.status === 'succeeded'
          ? 'succeeded'
          : 'failed'
        : Number(row.billed_credits) > 0
          ? 'succeeded'
          : 'failed';
    return terminalOutcome(row?.status, settlement.status);
  };
  const current = await read();
  const terminal = outcome(current);
  if (terminal !== 'pending') return terminal;
  if (
    !current ||
    !['reserved', 'running'].includes(current.status) ||
    settlement.actualCredits > current.reserved_credits
  )
    return 'pending';

  const workspaceKey = isMeetWorkspaceKeyRun(current.metadata ?? null);
  const metadata = current.metadata;
  if (
    !workspaceKey &&
    stage &&
    metadata &&
    typeof metadata === 'object' &&
    !Array.isArray(metadata) &&
    metadata.provider_dispatched === true
  ) {
    await stage(metadata).catch(() => undefined);
    const staged = outcome(await read());
    if (staged !== 'pending') return staged;
  }
  await settleMeetAiRun(settlement, workspaceKey).catch(() => undefined);
  return outcome(await read());
}
