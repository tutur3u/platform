import 'server-only';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import {
  beginAiStudioRun,
  type BeginAiStudioRunInput,
  settleAiStudioRun,
  type SettleAiStudioRunInput,
} from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';

export function isMeetWorkspaceKeyRun(metadata: Json): boolean {
  return (
    metadata !== null &&
    typeof metadata === 'object' &&
    !Array.isArray(metadata) &&
    metadata.app === 'meet' &&
    metadata.credentialSource === 'workspace' &&
    metadata.billing === 'byok'
  );
}

export async function beginMeetAiRun(input: BeginAiStudioRunInput) {
  const metadata = input.metadata;
  if (metadata == null || !isMeetWorkspaceKeyRun(metadata))
    return beginAiStudioRun(input);
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const { data, error } = await db
    .from('ai_studio_runs')
    .insert({
      actor_id: input.actorId,
      ws_id: input.workspaceId,
      request_id: input.requestId,
      idempotency_key: input.idempotencyKey,
      feature: input.feature,
      model_id: input.modelId,
      metadata,
      status: 'running',
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (error?.code === '23505')
    throw new AiStudioError('This request is already running or completed.', {
      code: 'invalid_request_error',
      status: 409,
    });
  if (error || !data) throw new Error('Meet workspace key run unavailable');
  return { runId: data.id };
}

export async function settleMeetAiRun(
  input: SettleAiStudioRunInput,
  workspaceKey: boolean
) {
  if (!workspaceKey) return settleAiStudioRun(input);
  if (input.actualCredits !== 0) throw new Error('Invalid workspace key usage');
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  // The service-only RPC rolls out independently of the app.
  const settle = db.rpc as unknown as (
    name: 'settle_meet_workspace_key_run',
    args: Record<string, Json>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  const { data, error } = await settle.call(
    db,
    'settle_meet_workspace_key_run',
    {
      p_run_id: input.runId,
      p_status: input.status,
      p_provider_cost_usd: input.providerCostUsd ?? 0,
      p_input_tokens: input.inputTokens ?? 0,
      p_output_tokens: input.outputTokens ?? 0,
      p_latency_ms: input.latencyMs ?? null,
      p_error_class: input.errorClass ?? null,
      p_metadata: input.metadata ?? {},
    }
  );
  if (error || data !== true)
    throw new Error('Meet workspace key settlement unavailable');
}
