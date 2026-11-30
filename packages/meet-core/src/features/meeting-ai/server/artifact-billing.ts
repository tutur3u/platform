import {
  measureByokMeetAi,
  meetAiCredentialMetadata,
} from '../../live-assistant/server/meet-ai-byok-ledger';
import {
  MeetAiProviderAttemptError,
  meetProviderFailure,
} from '../../live-assistant/server/meet-ai-provider-failure';
import { trackMeetProviderRequest } from '../../live-assistant/server/meet-ai-routing';
import { WORKSPACE_TIER_ORDER } from '@tuturuuu/utils/feature-tier-policy';
import { meetingProviderTransport } from './provider-transport';
import 'server-only';
import { generateMeetArtifact } from '@tuturuuu/ai/meetings/gemini';
import { geminiSttProvider } from '@tuturuuu/ai/meetings/stt-provider';
import { MEET_AI_MODEL, MEET_AI_PRICING } from '@tuturuuu/ai/meetings/usage';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import {
  beginAiStudioRun,
  recordAiStudioRunStep,
  settleAiStudioRun,
} from '@tuturuuu/ai/studio/metering';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { Effect } from '@tuturuuu/utils/effect';
import { z } from 'zod';
import { MEETING_APP } from '../../../runtime';
import { MeetAiError } from './access';
import {
  admitMeetCredits,
  type MeetCreditAdmission,
  meetCreditRefusal,
  transcriptRefusalViewer,
} from './credit-admission';
import { logMeetAiError } from './error-log';

type Input = Parameters<typeof generateMeetArtifact>[0];

/** The provider executes once; settlement retries reuse the same central run. */
export async function generateBilledMeetArtifact(
  input: Input,
  actor: {
    userId: string;
    meetingId: string;
    attemptId: string;
  },
  admission?: MeetCreditAdmission,
  hooks?: {
    /**
     * Runs after the central run is reserved and before the provider call.
     * A refusal here settles the run as failed with no credits and the
     * provider is never called.
     */
    beforeProvider?: () => Promise<void>;
  }
) {
  const { workspaceId, allowance, notesModel, credential } =
    admission ??
    (await admitMeetCredits(
      actor.userId,
      actor.meetingId,
      undefined,
      'transcript' in input ? 'notes' : 'transcription'
    ));
  const modelId = notesModel?.id ?? `google/${MEET_AI_MODEL}`;
  const pricing = notesModel
    ? {
        text: notesModel.inputPricePerToken * 1_000_000,
        audio: notesModel.inputPricePerToken * 1_000_000,
        output: notesModel.outputPricePerToken * 1_000_000,
      }
    : MEET_AI_PRICING;
  const metadata = {
    app: MEETING_APP,
    ...meetAiCredentialMetadata(credential),
    source: `${MEETING_APP}_artifact`,
    meetingId: actor.meetingId,
    operation: 'transcript' in input ? 'meeting_notes' : 'transcription',
  };
  const maxOutputTokens = Math.min(8192, allowance?.maxOutputTokens ?? 8192);
  let mayHaveIncurredCost = false;
  const generate = async () => {
    const providerOptions =
      credential?.providerOptions ?? (await meetingProviderTransport());
    const tracked = trackMeetProviderRequest(providerOptions.fetch);
    const options = {
      maxOutputTokens,
      provider: { ...providerOptions, fetch: tracked.fetch },
      ...(notesModel
        ? { notesModel: { name: notesModel.providerModelId, pricing } }
        : {}),
    };
    try {
      return await ('audioSegments' in input
        ? geminiSttProvider.transcribeBatch(
            input.audioSegments,
            input.hints,
            options
          )
        : generateMeetArtifact(input, options));
    } catch (error) {
      mayHaveIncurredCost = !tracked.beforeOutput();
      if (credential) {
        const failure = meetProviderFailure(
          error,
          tracked.beforeOutput(),
          tracked.dispatchUncertain()
        );
        if ('transcript' in input) throw failure;
        const invalidKey =
          failure.failure === 'auth' && credential?.source === 'workspace';
        const retry = failure.failure !== 'rate_limited' && !invalidKey;
        throw new MeetAiError(
          failure.failure === 'rate_limited' ? 429 : 503,
          'The meeting AI provider is unavailable',
          failure.failure === 'rate_limited'
            ? 'rate_limited'
            : invalidKey
              ? 'provider_key_invalid'
              : 'model_unavailable',
          undefined,
          {
            ...(await transcriptRefusalViewer(
              actor.userId,
              actor.meetingId,
              workspaceId
            )),
            workspaceId,
          },
          undefined,
          retry ? true : undefined
        );
      }
      throw error;
    }
  };
  if (credential?.billing === 'byok')
    return measureByokMeetAi(
      {
        userId: actor.userId,
        workspaceId,
        feature: 'generate',
        modelId,
        requestId: actor.attemptId,
        metadata,
      },
      async () => {
        await hooks?.beforeProvider?.();
        return generate();
      },
      ({ usage }) => (usage.available ? usage : undefined)
    );
  if (!allowance) throw new MeetAiError(503, 'AI credit admission unavailable');
  const db = await createAdminClient({ noCookie: true });
  const { data: allocation, error } = await db
    .from('ai_credit_plan_allocations')
    .select('markup_multiplier')
    .eq('tier', z.enum(WORKSPACE_TIER_ORDER).parse(allowance.tier))
    .eq('is_active', true)
    .single();
  const markup = Number(allocation?.markup_multiplier);
  if (error || !Number.isFinite(markup) || markup <= 0)
    throw new MeetAiError(503, 'AI pricing unavailable');
  if (maxOutputTokens < 1)
    throw new MeetAiError(402, 'AI output allowance unavailable');
  const audioBytes =
    'audio' in input
      ? input.audio.byteLength
      : 'audioSegments' in input
        ? input.audioSegments.reduce((sum, bytes) => sum + bytes.byteLength, 0)
        : 0;
  // Conservative bounds: PCM16 at 16 kHz, 100 input tokens per audio second;
  // text reserves one token per character plus the provider's fixed instructions.
  const inputBound =
    ('transcript' in input
      ? input.transcript.length
      : Math.ceil((audioBytes / 32000) * 100)) + 2048;
  const inputPrice = 'transcript' in input ? pricing.text : pricing.audio;
  const reservedCredits = Math.max(
    1,
    Math.ceil(
      ((inputBound * inputPrice + maxOutputTokens * pricing.output) / 100) *
        markup
    )
  );
  const run = await beginAiStudioRun({
    actorId: actor.userId,
    workspaceId,
    modelId,
    feature: 'generate',
    reservedCredits,
    requestId: actor.attemptId,
    idempotencyKey: actor.attemptId,
    rejectExisting: true,
    metadata,
  }).catch(async (error: unknown) => {
    if (error instanceof AiStudioError) {
      if (error.code === 'insufficient_credits')
        throw meetCreditRefusal(
          workspaceId,
          'CREDITS_EXHAUSTED',
          await transcriptRefusalViewer(
            actor.userId,
            actor.meetingId,
            workspaceId
          )
        );
      if (error.code === 'model_not_found')
        throw new MeetAiError(
          503,
          'The meeting AI model is temporarily unavailable',
          'MEET_AI_MODEL_UNAVAILABLE'
        );
    }
    throw error;
  });
  if (hooks?.beforeProvider) {
    try {
      await hooks.beforeProvider();
    } catch (error) {
      await settleAiStudioRun({
        runId: run.runId,
        status: 'failed',
        actualCredits: 0,
        errorClass: 'dispatch_refused',
        metadata: { ...metadata, usage_source: 'unavailable' },
      }).catch(() => {
        console.warn('Meeting AI run settlement pending', { runId: run.runId });
      });
      throw error;
    }
  }
  const started = Date.now();
  let measured: Awaited<ReturnType<typeof generateMeetArtifact>> | undefined;
  try {
    measured = await generate();
  } catch (error) {
    let settled = false;
    try {
      await settleAiStudioRun({
        runId: run.runId,
        status: 'failed',
        actualCredits: mayHaveIncurredCost ? reservedCredits : 0,
        errorClass: 'provider_failed',
        metadata: {
          ...metadata,
          usage_source: mayHaveIncurredCost
            ? 'unpriced_partial'
            : 'unavailable',
        },
      });
      settled = true;
    } catch (settlementError) {
      logMeetAiError('Meeting AI failure settlement failed', settlementError);
    }
    if (settled && error instanceof MeetAiProviderAttemptError) {
      error.settlementConfirmed = true;
      error.zeroSettlementConfirmed = !mayHaveIncurredCost;
    }
    throw error;
  }
  if (!measured.usage.available || measured.costUsd === null) {
    // Do not manufacture a bill from an estimate. The reservation and pending
    // run remain visible for reconciliation instead of returning unmetered output.
    throw new MeetAiError(503, 'AI usage accounting unavailable');
  }
  const actualCredits =
    measured.costUsd === 0
      ? 0
      : Math.max(1, (measured.costUsd / 0.0001) * markup);
  await Effect.runPromise(
    Effect.retry(
      Effect.tryPromise(() =>
        settleAiStudioRun({
          runId: run.runId,
          status: 'succeeded',
          actualCredits,
          providerCostUsd: measured.costUsd ?? 0,
          inputTokens: measured.usage.inputTokens ?? 0,
          outputTokens: measured.usage.outputTokens ?? 0,
          latencyMs: Date.now() - started,
          metadata: { ...metadata, usage_source: 'provider' },
        })
      ),
      { times: 2 }
    )
  );
  await recordAiStudioRunStep({
    runId: run.runId,
    sequence: 0,
    kind: 'model',
    name: metadata.operation,
    status: 'succeeded',
    modelId,
    billedCredits: actualCredits,
    providerCostUsd: measured.costUsd,
    inputTokens: measured.usage.inputTokens ?? 0,
    outputTokens: measured.usage.outputTokens ?? 0,
    latencyMs: Date.now() - started,
    metadata: { app: MEETING_APP, usage_source: 'provider' },
  }).catch(() => {
    console.warn('Meeting AI run step recording pending', { runId: run.runId });
  });
  return measured;
}
