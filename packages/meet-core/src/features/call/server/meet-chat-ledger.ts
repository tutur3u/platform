import 'server-only';

import {
  settleAiStudioRun,
  type SettleAiStudioRunInput,
} from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';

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
  stage?: () => Promise<void>
): Promise<MeetChatLedgerOutcome> {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const read = async () => {
    const { data, error } = await db
      .from('ai_studio_runs')
      .select('status, reserved_credits, metadata')
      .eq('id', settlement.runId)
      .eq('request_id', scope.requestId)
      .eq('ws_id', scope.workspaceId)
      .eq('actor_id', scope.actorId)
      .eq('feature', 'chat')
      .maybeSingle();
    return error ? null : data;
  };
  const current = await read();
  const terminal = terminalOutcome(current?.status, settlement.status);
  if (terminal !== 'pending') return terminal;
  if (
    !current ||
    !['reserved', 'running'].includes(current.status) ||
    settlement.actualCredits > current.reserved_credits
  )
    return 'pending';

  const metadata = current.metadata;
  if (
    stage &&
    metadata &&
    typeof metadata === 'object' &&
    !Array.isArray(metadata) &&
    metadata.provider_dispatched === true
  ) {
    await stage().catch(() => undefined);
    const staged = terminalOutcome((await read())?.status, settlement.status);
    if (staged !== 'pending') return staged;
  }
  await settleAiStudioRun(settlement).catch(() => undefined);
  return terminalOutcome((await read())?.status, settlement.status);
}
