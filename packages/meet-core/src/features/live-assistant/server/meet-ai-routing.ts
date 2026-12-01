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
import { creditSourceUnavailable } from './meet-ai-credit-source';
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
    outputStarted?: () => boolean;
    revalidatePayer?: () => Promise<void>;
    workspaceKey?: boolean;
  },
  attempt: (input: Attempt<M>) => Promise<T>
): Promise<{ result: T; notices?: string[]; providerWarning?: MeetAiRefusal }> {
  const { workspaceId, userId } = input;
  const { brokerPolicy, ...credentialContext } = input.resolve
    ? { brokerPolicy: 'required' as const }
    : await meetAiCredentialContext(input.environmentKey);
  try {
    const routed = await runWithAiFallback(
      models.map(({ id }) => ({ provider: 'google', modelId: id })),
      {
        brokerPolicy,
        feature: input.feature,
        payerWsId: workspaceId,
        userId,
        maxCandidates: input.maxCandidates ?? 2,
        outputStarted: input.outputStarted ?? (() => false),
        isRetryEligible: (error) =>
          error instanceof MeetAiProviderAttemptError &&
          error.dispatchedWithoutOutput &&
          error.zeroSettlementConfirmed,
        resolve: async (request) => {
          const credential = await (
            input.resolve ??
            ((r) => resolveAiCredential(r, brokerPolicy, credentialContext))
          )({
            ...request,
            ...(input.workspaceKey ? { workspaceKeys: true } : {}),
          });
          // A meeting that explicitly selects a workspace key cannot spend
          // platform credits after the owner removes or disables the key.
          return input.workspaceKey &&
            credential.ok &&
            credential.source !== 'workspace'
            ? {
                ok: false,
                refusal: {
                  code: 'provider_key_invalid',
                  provider: request.provider,
                  fix: 'fix_workspace_key',
                },
              }
            : credential;
        },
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
          if (error instanceof MeetAiProviderAttemptError) throw error;
          throw new StopFallback(error);
        }
      }
    );
    return {
      result: routed.result,
      ...(routed.attempts.length > 1
        ? { notices: [MeetAiNotice.ModelFallbackUsed] }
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
      if (input.workspaceKey && error.refusal) throw creditSourceUnavailable();
      const code =
        (error.refusal?.code === 'provider_not_configured'
          ? error.refusal.code
          : undefined) ??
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
  let pending = 0;
  let brokerRejectedWithoutCharge = false;
  const beforeOutput = () =>
    pending === 0 && !mayHaveOutput && !dispatch.signal.aborted;
  const tracked = (async (request, init) => {
    dispatch.signal.throwIfAborted();
    pending++;
    try {
      const response = await upstream(request, init);
      const uncertain = providerDispatchUncertain(response, !!brokerFetch);
      if (uncertain) dispatch.abort();
      brokerRejectedWithoutCharge ||=
        !!brokerFetch && !response.ok && !uncertain;
      mayHaveOutput ||= response.ok;
      return response;
    } catch (error) {
      dispatch.abort();
      throw error;
    } finally {
      pending--;
    }
  }) as typeof fetch;
  return {
    fetch: tracked,
    signal: dispatch.signal,
    beforeOutput,
    dispatchUncertain: () => pending > 0 || dispatch.signal.aborted,
    confirmedNoCharge: () => brokerRejectedWithoutCharge && beforeOutput(),
  };
}
