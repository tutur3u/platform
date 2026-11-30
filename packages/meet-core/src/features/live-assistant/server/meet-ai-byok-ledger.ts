import 'server-only';
import type { AiCredential } from '@tuturuuu/ai/routing';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { MeetAiProviderAttemptError } from './meet-ai-provider-failure';

type Usage = { inputTokens: number; outputTokens: number };

export function meetAiCredentialMetadata(
  credential?: AiCredential
): Record<string, Json> {
  return credential
    ? {
        credentialSource: credential.source,
        credentialRef: credential.keyRef,
        billing: credential.billing,
      }
    : {};
}

/** Records a BYOK attempt in the usage ledger without touching credit balances. */
export async function measureByokMeetAi<T>(
  input: {
    userId: string;
    workspaceId: string;
    feature: 'chat' | 'generate';
    modelId: string;
    requestId: string;
    metadata: Record<string, Json>;
  },
  execute: () => Promise<T>,
  usageOf: (outcome: T) => Usage | undefined
) {
  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const allowed = await db.rpc('ai_studio_model_allowed', {
    p_ws_id: input.workspaceId,
    p_api_key_id: null as unknown as string,
    p_model_id: input.modelId,
  });
  if (allowed.error)
    throw new MeetCallAccessError(503, 'AI model policy is unavailable');
  if (!allowed.data)
    throw new MeetCallAccessError(
      402,
      'The workspace plan does not allow this model',
      'model_not_on_plan'
    );
  const { data: run, error } = await db
    .from('ai_studio_runs')
    .insert({
      actor_id: input.userId,
      feature: input.feature,
      idempotency_key: input.requestId,
      request_id: input.requestId,
      ws_id: input.workspaceId,
      model_id: input.modelId,
      metadata: input.metadata,
      status: 'running',
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (error || !run)
    throw new MeetCallAccessError(
      error?.code === '23505' ? 409 : 503,
      'AI usage receipt is unavailable',
      'temporary_error_retry'
    );

  const settle = async (status: 'succeeded' | 'failed', usage?: Usage) => {
    const { data, error: lookupError } = await db
      .from('ai_studio_runs')
      .update({
        status,
        completed_at: new Date().toISOString(),
        ...(status === 'failed' ? { error_class: 'provider_failed' } : {}),
        ...(usage
          ? {
              input_tokens: usage.inputTokens,
              output_tokens: usage.outputTokens,
            }
          : {}),
      })
      .eq('id', run.id)
      .eq('status', 'running')
      .select('id')
      .maybeSingle();
    if (lookupError || !data)
      throw new MeetCallAccessError(
        503,
        'AI usage receipt could not be settled',
        'temporary_error_retry'
      );
  };

  let outcome: T;
  try {
    outcome = await execute();
  } catch (cause) {
    await settle('failed');
    if (cause instanceof MeetAiProviderAttemptError) {
      cause.zeroSettlementConfirmed = true;
      cause.settlementConfirmed = true;
    }
    throw cause;
  }
  await settle('succeeded', usageOf(outcome));
  return outcome;
}
