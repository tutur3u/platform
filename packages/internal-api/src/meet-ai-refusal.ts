export const MeetAiRefusalCode = {
  OwnerMustEnable: 'owner_must_enable',
  TermsRequired: 'terms_required',
  OutOfCredits: 'out_of_credits',
  OperatorDisabled: 'operator_disabled',
  TemporaryErrorRetry: 'temporary_error_retry',
  ConsentRequired: 'consent_required',
  AccountConfirmationRequired: 'account_confirmation_required',
  AiDataConsentRequired: 'ai_data_consent_required',
  AccountIneligible: 'account_ineligible',
  MeetingUnavailable: 'meeting_unavailable',
  RateLimited: 'rate_limited',
  DailyCreditLimit: 'daily_credit_limit',
  RoomBudgetReached: 'room_budget_reached',
  MiraAttendeeLimitReached: 'mira_attendee_limit_reached',
  MiraAttendeeAbsent: 'mira_attendee_absent',
  MiraAttendeeRecoveryUnavailable: 'mira_attendee_recovery_unavailable',
  MiraAttendeeMuted: 'mira_attendee_muted',
  MiraAttendeeStopped: 'mira_attendee_stopped',
  MiraAttendeeEnded: 'mira_attendee_ended',
  MiraAttendeeRequestRequired: 'mira_attendee_request_required',
  ContentFiltered: 'content_filtered',
  OutputLimit: 'output_limit',
  ModelUnavailable: 'model_unavailable',
  ModelNotOnPlan: 'model_not_on_plan',
} as const;

export type MeetAiRefusalCode =
  (typeof MeetAiRefusalCode)[keyof typeof MeetAiRefusalCode];

type WorkspaceOptInCode =
  | typeof MeetAiRefusalCode.OwnerMustEnable
  | typeof MeetAiRefusalCode.TermsRequired
  | typeof MeetAiRefusalCode.ModelNotOnPlan;

export type MeetAiRefusal =
  | {
      code: typeof MeetAiRefusalCode.MiraAttendeeLimitReached;
      limit: 'per_person' | 'per_minute' | 'per_meeting';
      canRaise: boolean;
    }
  | { code: WorkspaceOptInCode; viewerIsOwner: false }
  | { code: WorkspaceOptInCode; viewerIsOwner: true; enablePath: string }
  | {
      code: typeof MeetAiRefusalCode.OutOfCredits;
      viewerCanManageCredits?: false;
    }
  | {
      code: typeof MeetAiRefusalCode.OutOfCredits;
      viewerCanManageCredits: true;
      billingPath: string;
    }
  | {
      code: Exclude<
        MeetAiRefusalCode,
        | WorkspaceOptInCode
        | typeof MeetAiRefusalCode.OutOfCredits
        | typeof MeetAiRefusalCode.MiraAttendeeLimitReached
      >;
      retryWithNewRequestId?: true;
    };

const refusalCodes: ReadonlySet<string> = new Set(
  Object.values(MeetAiRefusalCode)
);
const billingPathPattern =
  /^\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/billing$/i;
const enablePathPattern = /^\/r\/[a-z0-9-]+\?settingsTab=mira$/i;

export function isPublicMeetAiRefusalCode(code: string) {
  return refusalCodes.has(code);
}

export function readMeetAiRefusal(value: unknown): MeetAiRefusal | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('code' in value) ||
    typeof value.code !== 'string' ||
    !refusalCodes.has(value.code)
  )
    return undefined;
  const code = value.code as MeetAiRefusal['code'];
  if (code === MeetAiRefusalCode.MiraAttendeeLimitReached)
    return 'limit' in value &&
      (value.limit === 'per_person' ||
        value.limit === 'per_minute' ||
        value.limit === 'per_meeting') &&
      'canRaise' in value &&
      typeof value.canRaise === 'boolean'
      ? { code, limit: value.limit, canRaise: value.canRaise }
      : undefined;
  if (
    code === MeetAiRefusalCode.OwnerMustEnable ||
    code === MeetAiRefusalCode.TermsRequired ||
    code === MeetAiRefusalCode.ModelNotOnPlan
  )
    return 'viewerIsOwner' in value &&
      value.viewerIsOwner === true &&
      'enablePath' in value &&
      typeof value.enablePath === 'string' &&
      enablePathPattern.test(value.enablePath)
      ? { code, viewerIsOwner: true, enablePath: value.enablePath }
      : { code, viewerIsOwner: false };
  if (code === MeetAiRefusalCode.OutOfCredits)
    return 'viewerCanManageCredits' in value &&
      value.viewerCanManageCredits === true &&
      'billingPath' in value &&
      typeof value.billingPath === 'string' &&
      billingPathPattern.test(value.billingPath)
      ? { code, viewerCanManageCredits: true, billingPath: value.billingPath }
      : { code, viewerCanManageCredits: false };
  return 'retryWithNewRequestId' in value &&
    value.retryWithNewRequestId === true
    ? { code, retryWithNewRequestId: true }
    : { code };
}
