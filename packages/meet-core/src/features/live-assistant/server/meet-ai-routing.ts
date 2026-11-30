import 'server-only';
import {
  type AiCredential,
  type AiCredentialRequest,
  type AiCredentialResult,
  AiFallbackExhaustedError,
  type AiFeatureKey,
  resolveAiCredential,
  runWithAiFallback,
} from '@tuturuuu/ai/routing';
import { MeetAiNotice } from '@tuturuuu/internal-api/meet-ai-settings';
import type { MeetAiRefusal } from '@tuturuuu/internal-api/meet-ai-refusal';
import { meetAiCredentialContext } from './meet-ai-credential-context';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { meetAiRefusal } from './refusals';
import {
  MeetAiProviderAttemptError,
  providerDispatchUncertain,
} from './meet-ai-provider-failure';

class StopFallback extends Error {
  readonly statusCode = 400;

  constructor(readonly original: unknown) {
    super('Meet AI attempt cannot be repeated');
  }
}

export function meetAiRoutingRefusal(code: string, payerWorkspaceId: string) {
  const access = new MeetCallAccessError(
    code === 'rate_limited' ? 429 : 503,
    'Meeting AI provider unavailable',
    code
  );
  access.meetAiPayerWorkspaceId = payerWorkspaceId;
  if (code === 'model_unavailable') access.meetAiProviderTemporary = true;
  return access;
}

function providerCode(failure: MeetAiProviderAttemptError) {
  if (failure.failure === 'rate_limited') return 'rate_limited';
  if (failure.failure === 'auth' && failure.credentialSource === 'workspace')
    return 'provider_key_invalid';
  return 'model_unavailable';
}

type Attempt<T> = {
  model: T;
  credential: AiCredential;
  requestId: string;
  candidate: { index: 0 | 1; hasNext: boolean };
};

export async function executeMeetAiCandidates<M extends { id: string }, T>(
  models: readonly M[],
  input: {
    feature: AiFeatureKey;
    workspaceId: string;
    userId: string;
    meetingId: string;
    requestId: string;
    environmentKey?: string;
    resolve?: (request: AiCredentialRequest) => Promise<AiCredentialResult>;
    maxCandidates?: 1 | 2;
    workspaceKeys?: false;
    outputStarted?: () => boolean;
    revalidatePayer?: () => Promise<void>;
  },
  attempt: (input: Attempt<M>) => Promise<T>
): Promise<{ result: T; notices?: string[]; providerWarning?: MeetAiRefusal }> {
  const { workspaceId, userId } = input;
  const credentialContext = input.resolve
    ? {}
    : await meetAiCredentialContext();
  try {
    const routed = await runWithAiFallback(
      models.map(({ id }) => ({ provider: 'google', modelId: id })),
      {
        feature: input.feature,
        payerWsId: workspaceId,
        userId,
        maxCandidates: input.maxCandidates ?? 2,
        outputStarted: input.outputStarted ?? (() => false),
        isRetryEligible: (error) =>
          error instanceof MeetAiProviderAttemptError &&
          error.dispatchedWithoutOutput &&
          error.zeroSettlementConfirmed,
        resolve:
          input.resolve ??
          ((request) =>
            resolveAiCredential(
              { ...request, workspaceKeys: input.workspaceKeys },
              {
                ...credentialContext,
                requireBrokerResolution: true,
                ...(input.environmentKey === undefined
                  ? {}
                  : { environmentKey: () => input.environmentKey }),
              }
            )),
      },
      async ({ attempt: index, credential, idempotencySuffix }) => {
        try {
          const model = models[index];
          if (!model || (index !== 0 && index !== 1))
            throw new Error('Missing eligible Meet AI model');
          await input.revalidatePayer?.();
          return await attempt({
            model,
            credential,
            candidate: {
              index,
              hasNext:
                index === 0 && models.length > 1 && input.maxCandidates !== 1,
            },
            requestId: `${input.requestId}:${idempotencySuffix}`,
          });
        } catch (error) {
          if (error instanceof MeetAiProviderAttemptError) {
            error.credentialSource = credential.source;
            throw error;
          }
          throw new StopFallback(error);
        }
      }
    );
    return {
      result: routed.result,
      ...(routed.attempts.length > 1
        ? { notices: [MeetAiNotice.ModelFallbackUsed] }
        : {}),
      ...(routed.workspaceKeyIssue
        ? {
            providerWarning: await meetAiRefusal({
              status: 503,
              code: 'provider_key_invalid',
              viewer: {
                userId,
                workspaceId,
                meetingId: input.meetingId,
                isHost: false,
              },
            }),
          }
        : {}),
    };
  } catch (error) {
    if (error instanceof StopFallback) {
      const cause = error.original;
      if (cause instanceof MeetCallAccessError) {
        cause.meetAiPayerWorkspaceId ??= workspaceId;
        throw cause;
      }
      if (cause instanceof MeetAiProviderAttemptError)
        throw meetAiRoutingRefusal(providerCode(cause), workspaceId);
      throw cause;
    }
    if (error instanceof MeetAiProviderAttemptError) {
      const refusal = meetAiRoutingRefusal(providerCode(error), workspaceId);
      if (error.settlementConfirmed) refusal.aiBillingSettled = true;
      throw refusal;
    }
    if (error instanceof AiFallbackExhaustedError) {
      const code =
        error.refusal?.code ??
        (error.lastFailure instanceof MeetAiProviderAttemptError
          ? providerCode(error.lastFailure)
          : 'provider_unavailable');
      const refusal = meetAiRoutingRefusal(
        code === 'provider_unavailable' ? 'model_unavailable' : code,
        workspaceId
      );
      if (
        error.lastFailure instanceof MeetAiProviderAttemptError &&
        error.lastFailure.settlementConfirmed
      )
        refusal.aiBillingSettled = true;
      throw refusal;
    }
    throw error;
  }
}

/** A transport error or successful intermediate step can have incurred cost. */
export function trackMeetProviderRequest(brokerFetch?: typeof fetch) {
  const upstream = brokerFetch ?? fetch;
  const dispatch = new AbortController();
  let mayHaveOutput = false;
  const tracked = (async (request, init) => {
    dispatch.signal.throwIfAborted();
    try {
      const response = await upstream(request, init);
      if (providerDispatchUncertain(response, !!brokerFetch)) dispatch.abort();
      mayHaveOutput ||= response.ok;
      return response;
    } catch (error) {
      dispatch.abort();
      throw error;
    }
  }) as typeof fetch;
  return {
    fetch: tracked,
    signal: dispatch.signal,
    beforeOutput: () => !mayHaveOutput && !dispatch.signal.aborted,
    dispatchUncertain: () => dispatch.signal.aborted,
  };
}
