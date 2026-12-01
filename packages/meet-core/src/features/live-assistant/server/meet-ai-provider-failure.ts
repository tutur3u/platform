import 'server-only';
import { MeetAiGenerationError } from '@tuturuuu/ai/meetings/failure';
import {
  classifyAiProviderFailure,
  type AiProviderFailure,
} from '@tuturuuu/ai/routing';

import {
  AI_BROKER_DISPATCH_HEADER,
  isAiProviderRequestRejection,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';

/** Unknown failures stay uncertain when an older broker sends no marker. */
export function providerDispatchUncertain(
  response: Response,
  brokered: boolean
) {
  const dispatch = brokered
    ? response.headers.get(AI_BROKER_DISPATCH_HEADER)
    : null;
  if (response.ok) return dispatch !== null;
  if (dispatch === 'not_sent') return false;
  return (
    dispatch !== 'rejected_no_charge' ||
    !isAiProviderRequestRejection(response.status)
  );
}

const statusByFailure: Record<AiProviderFailure, number> = {
  rate_limited: 429,
  auth: 403,
  unavailable: 502,
  fatal: 400,
};

/** A sanitized provider failure. It can be retried only after zero settlement. */
export class MeetAiProviderAttemptError extends Error {
  readonly statusCode: number;
  zeroSettlementConfirmed = false;
  settlementConfirmed = false;

  constructor(
    readonly failure: AiProviderFailure,
    readonly dispatchedWithoutOutput: boolean,
    readonly dispatchUncertain: boolean,
    readonly brokerRejectedWithoutCharge = false
  ) {
    super('Meet AI provider attempt failed');
    this.statusCode = statusByFailure[failure];
  }
}

export function meetProviderFailure(
  cause: unknown,
  dispatchedWithoutOutput: boolean,
  dispatchUncertain = false,
  brokerRejectedWithoutCharge = false
) {
  const classified =
    cause instanceof MeetAiGenerationError && cause.providerStatus !== null
      ? { statusCode: cause.providerStatus }
      : cause;
  return new MeetAiProviderAttemptError(
    classifyAiProviderFailure(classified),
    dispatchedWithoutOutput && !dispatchUncertain,
    dispatchUncertain,
    brokerRejectedWithoutCharge
  );
}
