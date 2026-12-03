import {
  MEET_AI_REFUSAL_CODES,
  type MeetAiRefusal,
  type MeetAiRefusalCode,
} from './refusal-types';

const refusalCodes = new Set<string>(MEET_AI_REFUSAL_CODES);

/**
 * Error codes from Meet AI routes that predate the structured refusal, so a
 * response without one still lands on a specific state.
 */
const legacyCodes: Record<string, MeetAiRefusal> = {
  ai_consent_required: { code: 'ai_data_consent_required' },
  MIRA_ACCOUNT_CONFIRMATION_REQUIRED: { code: 'account_confirmation_required' },
  MIRA_ACCOUNT_UNAVAILABLE: { code: 'account_ineligible' },
  MIRA_PLAN_REQUIRED: { code: 'plan_required' },
  MIRA_CONSENT_REQUIRED: { code: 'consent_required' },
  MIRA_ROOM_CONSENT_REQUIRED: { code: 'consent_required' },
  MEET_SELF_MIRA_REQUIRED: { code: 'consent_required' },
  MIRA_PRIVATE_OFF: { code: 'consent_required' },
  MIRA_CREDITS_UNAVAILABLE: { code: 'out_of_credits' },
  MEET_AI_CREDITS_EXHAUSTED: { code: 'out_of_credits' },
  MEET_AI_CREDITS_DAILY_LIMIT: { code: 'daily_credit_limit' },
  MIRA_DEPLOYMENT_DISABLED: { code: 'operator_disabled' },
  MIRA_DEPLOYMENT_UNAVAILABLE: { code: 'operator_disabled' },
  MIRA_PRIVATE_CONSENT_UNAVAILABLE: { code: 'meeting_unavailable' },
  MIRA_PRIVATE_JOIN_REQUIRED: { code: 'meeting_unavailable' },
  MIRA_PRIVATE_ROOM_UNAVAILABLE: { code: 'meeting_unavailable' },
  MIRA_PRIVATE_CONTENT_FILTERED: { code: 'content_filtered' },
  MIRA_PRIVATE_OUTPUT_LIMIT: { code: 'output_limit' },
  MIRA_PRIVATE_MODEL_UNAVAILABLE: { code: 'model_unavailable' },
  MEET_AI_MODEL_UNAVAILABLE: { code: 'model_unavailable' },
  MIRA_PROVIDER_UNAVAILABLE: { code: 'model_unavailable' },
  MIRA_PRIVATE_RATE_LIMITED: { code: 'rate_limited' },
  MEET_AI_RATE_LIMITED: { code: 'rate_limited' },
  MIRA_PRIVATE_REQUEST_FAILED: {
    code: 'temporary_error_retry',
    retryWithNewRequestId: true,
  },
  MIRA_PRIVATE_PROVIDER_FAILED: { code: 'temporary_error_retry' },
  MIRA_PRIVATE_FAILED: { code: 'temporary_error_retry' },
  MIRA_SERVICE_UNAVAILABLE: { code: 'temporary_error_retry' },
  MIRA_WORKSPACE_DISABLED_UNAVAILABLE: { code: 'owner_must_enable' },
  MIRA_WORKSPACE_UNAVAILABLE: { code: 'terms_required' },
};

/** Relative app paths, or https links on a Tuturuuu host. */
export function safeRefusalHref(value: unknown) {
  if (typeof value !== 'string' || !value) return undefined;
  if (/^\/(?![/\\])/u.test(value)) return value;
  try {
    const url = new URL(value);
    const host = url.hostname;
    return url.protocol === 'https:' &&
      (host === 'tuturuuu.com' || host.endsWith('.tuturuuu.com'))
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function parseRefusal(value: unknown): MeetAiRefusal | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.code !== 'string' || !refusalCodes.has(record.code))
    return null;
  const refusal: MeetAiRefusal = { code: record.code as MeetAiRefusalCode };
  if (typeof record.viewerIsOwner === 'boolean')
    refusal.viewerIsOwner = record.viewerIsOwner;
  if (typeof record.viewerCanManageCredits === 'boolean')
    refusal.viewerCanManageCredits = record.viewerCanManageCredits;
  if (record.retryWithNewRequestId === true)
    refusal.retryWithNewRequestId = true;
  if (refusal.code === 'room_mira_disabled') {
    const settingsPath = safeRefusalHref(record.settingsPath);
    if (settingsPath) refusal.settingsPath = settingsPath;
  }
  const enablePath = safeRefusalHref(record.enablePath);
  if (enablePath && refusal.viewerIsOwner) refusal.enablePath = enablePath;
  const billingPath = safeRefusalHref(record.billingPath);
  if (billingPath && refusal.viewerCanManageCredits)
    refusal.billingPath = billingPath;
  return refusal;
}

/**
 * The refusal `parseInternalApiError` attached as `meetAiRefusal`, checked
 * again here so links the viewer may not use never render.
 */
export function structuredMeetAiRefusal(error: unknown) {
  return error && typeof error === 'object' && 'meetAiRefusal' in error
    ? parseRefusal(error.meetAiRefusal)
    : null;
}

/**
 * The refusal a failed Meet AI request carries, or the closest state for an
 * older error code. Unknown failures become a retryable temporary error.
 */
export function meetAiRefusalFromError(error: unknown): MeetAiRefusal {
  const record =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : {};
  const structured = structuredMeetAiRefusal(error);
  if (structured) return structured;
  const code = typeof record.code === 'string' ? record.code : undefined;
  // Refusal routes also name the refusal code at the top level.
  if (code && refusalCodes.has(code))
    return parseRefusal({ code }) ?? { code: 'temporary_error_retry' };
  if (code && Object.hasOwn(legacyCodes, code))
    return { ...legacyCodes[code]! };
  if (record.status === 402) return { code: 'out_of_credits' };
  if (record.status === 429) return { code: 'rate_limited' };
  return { code: 'temporary_error_retry' };
}

/** Seconds before a rate-limited retry, from `Retry-After` when present. */
export function refusalCooldownSeconds(error: unknown) {
  const value =
    error && typeof error === 'object' && 'retryAfter' in error
      ? Number(error.retryAfter)
      : Number.NaN;
  return Number.isFinite(value) && value > 0 ? Math.min(value, 120) : 10;
}
