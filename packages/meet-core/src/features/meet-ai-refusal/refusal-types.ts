import type {
  MeetAiRefusal as HostMeetAiRefusal,
  MeetAiRefusalCode as HostMeetAiRefusalCode,
} from '@tuturuuu/internal-api';

/** Room Mira attendee refusals from the `/assistant` route. */
export const MEET_AI_ATTENDEE_REFUSAL_CODES = [
  'room_budget_reached',
  'mira_attendee_limit_reached',
  'mira_attendee_absent',
  'mira_attendee_muted',
  'mira_attendee_stopped',
  'mira_attendee_ended',
  'mira_attendee_recovery_unavailable',
  'mira_attendee_request_required',
] as const;

/** Platform provider setup failures. */
export const MEET_AI_PROVIDER_REFUSAL_CODES = [
  'provider_not_configured',
] as const;

const HOST_REFUSAL_CODES = [
  'owner_must_enable',
  'terms_required',
  'room_mira_disabled',
  'out_of_credits',
  'operator_disabled',
  'temporary_error_retry',
  'consent_required',
  'account_confirmation_required',
  'ai_data_consent_required',
  'account_ineligible',
  'plan_required',
  'meeting_unavailable',
  'rate_limited',
  'daily_credit_limit',
  'content_filtered',
  'output_limit',
  'model_unavailable',
  'model_not_on_plan',
  'credit_source_revoked',
  ...MEET_AI_PROVIDER_REFUSAL_CODES,
] as const satisfies readonly HostMeetAiRefusalCode[];

type MissingHostCode = Exclude<
  HostMeetAiRefusalCode,
  | (typeof HOST_REFUSAL_CODES)[number]
  | (typeof MEET_AI_ATTENDEE_REFUSAL_CODES)[number]
>;

export type MeetAiRefusalCode =
  | HostMeetAiRefusalCode
  | (typeof MEET_AI_ATTENDEE_REFUSAL_CODES)[number]
  | (typeof MEET_AI_PROVIDER_REFUSAL_CODES)[number];

/**
 * Every code the presenter renders. Listed rather than read from the
 * package at runtime so tests that mock `@tuturuuu/internal-api` still load;
 * the type fails to compile if a host code is missing.
 */
export const MEET_AI_REFUSAL_CODES: readonly MeetAiRefusalCode[] &
  ([MissingHostCode] extends [never] ? unknown : never) = [
  ...HOST_REFUSAL_CODES,
  ...MEET_AI_ATTENDEE_REFUSAL_CODES,
];

/**
 * What the presenter reads from a refusal. Every `MeetAiRefusal` variant
 * from `@tuturuuu/internal-api` fits this view; a fallback built from an
 * older error code may leave the owner unknown.
 */
export type MeetAiRefusal = {
  code: MeetAiRefusalCode;
  /** Enable and terms refusals: the viewer owns the host workspace. */
  viewerIsOwner?: boolean;
  /** Owner-only path that fixes the refusal (Mira settings). */
  enablePath?: string;
  settingsPath?: string;
  viewerCanManageCredits?: boolean;
  billingPath?: string;
  retryWithNewRequestId?: boolean;
};

/** Compile-time proof that the package refusal fits the presenter view. */
export function presentableRefusal(refusal: HostMeetAiRefusal): MeetAiRefusal {
  return refusal;
}
