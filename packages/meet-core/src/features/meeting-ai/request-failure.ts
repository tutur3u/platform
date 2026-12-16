/** Only fixed diagnostic codes and valid HTTP status values cross the UI boundary. */
const codes = new Set([
  'MEET_AI_NOT_CONFIGURED',
  'MEET_AI_PROVIDER_UNAVAILABLE',
  'MEET_AI_PROVIDER_LIMIT',
  'MEET_AI_PROVIDER_TIMEOUT',
  'MEET_AI_PROVIDER_NETWORK',
  'MEET_AI_PROCESSING_FAILED',
  'MEET_AI_CREDIT_CHECK_FAILED',
  'owner_must_enable',
  'terms_required',
  'operator_disabled',
  'temporary_error_retry',
  'out_of_credits',
  'rate_limited',
  'daily_credit_limit',
  'model_unavailable',
  'model_not_on_plan',
  'MEET_AI_CREDITS_EXHAUSTED',
  'MEET_AI_CREDITS_DAILY_LIMIT',
  'MEET_AI_MODEL_NOT_ON_PLAN',
  'MEET_AI_MODEL_UNAVAILABLE',
  'MEET_AI_CREDITS_UNAVAILABLE',
  'MEET_AI_RATE_LIMITED',
  'MEET_AI_LIMITER_UNAVAILABLE',
  'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  'consent_required',
  'account_confirmation_required',
  'ai_data_consent_required',
  'MIRA_ROOM_CONSENT_REQUIRED',
  'MIRA_ROOM_NOTICE_MODE_STALE',
  'MEET_SELF_MIRA_REQUIRED',
  'MEET_SELF_EVIDENCE_REQUIRED',
]);
const creditReasons: Record<string, MeetingAiCreditReason> = {
  out_of_credits: 'credits_exhausted',
  daily_credit_limit: 'credits_daily_limit',
  model_not_on_plan: 'credits_model_not_on_plan',
  MEET_AI_CREDITS_EXHAUSTED: 'credits_exhausted',
  MEET_AI_CREDITS_DAILY_LIMIT: 'credits_daily_limit',
  MEET_AI_MODEL_NOT_ON_PLAN: 'credits_model_not_on_plan',
};
export type MeetingAiCreditReason =
  | 'credits_exhausted'
  | 'credits_daily_limit'
  | 'credits_model_not_on_plan'
  | 'credits_unavailable';

export function meetingAiRequestFailure(error: unknown) {
  const record = typeof error === 'object' && error !== null ? error : {};
  const rawStatus = 'status' in record ? record.status : undefined;
  const status =
    typeof rawStatus === 'number' &&
    Number.isInteger(rawStatus) &&
    rawStatus >= 400 &&
    rawStatus <= 599
      ? rawStatus
      : null;
  const rawCode = 'code' in record ? record.code : undefined;
  const code =
    typeof rawCode === 'string' && codes.has(rawCode) ? rawCode : null;
  if (
    code === 'MIRA_ROOM_CONSENT_REQUIRED' ||
    code === 'MIRA_ROOM_NOTICE_MODE_STALE' ||
    code === 'MEET_SELF_MIRA_REQUIRED' ||
    code === 'consent_required' ||
    code === 'account_confirmation_required' ||
    code === 'ai_data_consent_required'
  )
    return { status, code, key: 'failure_mira_consent' } as const;
  // Someone whose words are in the transcript has not allowed it.
  if (
    code === 'MEET_TRANSCRIPT_CONSENT_REQUIRED' ||
    code === 'MEET_SELF_EVIDENCE_REQUIRED'
  )
    return { status, code, key: 'failure_transcript_consent' } as const;
  if (code === 'MEET_AI_MODEL_UNAVAILABLE' || code === 'model_unavailable')
    return { status, code, key: 'failure_model_unavailable' } as const;
  if (code === 'rate_limited')
    return { status, code, key: 'failure_limit' } as const;
  const key =
    status === 402
      ? 'failure_credits'
      : status === 401 || status === 403
        ? 'failure_access'
        : status === 409
          ? 'failure_conflict'
          : code === 'MEET_AI_PROVIDER_LIMIT' || status === 429
            ? 'failure_limit'
            : status === 502 ||
                status === 503 ||
                status === 504 ||
                code?.startsWith('MEET_AI_PROVIDER_') ||
                code === 'MEET_AI_NOT_CONFIGURED' ||
                code === 'MEET_AI_PROCESSING_FAILED'
              ? 'failure_unavailable'
              : null;
  return { status, code, key } as const;
}

/** The room refused a chunk because someone has not allowed the transcript. */
export function isTranscriptConsentRefusal(error: unknown) {
  return (
    meetingAiRequestFailure(error).code === 'MEET_TRANSCRIPT_CONSENT_REQUIRED'
  );
}

export function isTranscriptNotActive(error: unknown) {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  if (error.status !== 409 && error.status !== 503) return false;
  if ('code' in error && error.code === 'MEET_TRANSCRIPT_NOT_ACTIVE')
    return true;
  return (
    'message' in error &&
    typeof error.message === 'string' &&
    /^(?:transcript(?:ion)?(?: session)? (?:has ended|is not active)|session is not active)\b/i.test(
      error.message
    )
  );
}

/** A 402 is a billing refusal that every later upload window would repeat. */
export function meetingAiCreditReason(
  error: unknown
): MeetingAiCreditReason | null {
  const { status, code } = meetingAiRequestFailure(error);
  if (
    status !== 402 ||
    code === 'rate_limited' ||
    code === 'model_unavailable' ||
    code === 'MEET_AI_MODEL_UNAVAILABLE'
  )
    return null;
  return (code && creditReasons[code]) || 'credits_unavailable';
}

export function meetingAiGenerationFailureCode(reason: unknown) {
  switch (reason) {
    case 'missing_configuration':
      return 'MEET_AI_NOT_CONFIGURED';
    case 'quota_exceeded':
      return 'MEET_AI_PROVIDER_LIMIT';
    case 'timeout':
      return 'MEET_AI_PROVIDER_TIMEOUT';
    case 'network_error':
      return 'MEET_AI_PROVIDER_NETWORK';
    case 'invalid_api_key':
    case 'api_disabled':
    case 'unsupported_location':
    case 'access_denied':
    case 'model_not_found':
    case 'provider_rejected_request':
      return 'MEET_AI_PROVIDER_UNAVAILABLE';
    default:
      return 'MEET_AI_PROCESSING_FAILED';
  }
}
