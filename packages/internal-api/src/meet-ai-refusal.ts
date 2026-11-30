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
  CreditSourceRevoked: 'credit_source_revoked',
  ProviderNotConfigured: 'provider_not_configured',
  ProviderKeyInvalid: 'provider_key_invalid',
} as const;

export type MeetAiRefusalCode =
  (typeof MeetAiRefusalCode)[keyof typeof MeetAiRefusalCode];

type WorkspaceOptInCode =
  | typeof MeetAiRefusalCode.OwnerMustEnable
  | typeof MeetAiRefusalCode.TermsRequired;

type CreditRefusalCode =
  | typeof MeetAiRefusalCode.OutOfCredits
  | typeof MeetAiRefusalCode.DailyCreditLimit
  | typeof MeetAiRefusalCode.ModelNotOnPlan;

type ProviderRefusalCode =
  | typeof MeetAiRefusalCode.ProviderNotConfigured
  | typeof MeetAiRefusalCode.ProviderKeyInvalid;

export type MeetAiFix =
  | 'switch_credit_source'
  | 'pick_model'
  | 'top_up'
  | 'add_workspace_key'
  | 'contact_admin'
  | 'retry';

type OwnerAction =
  | { viewerIsOwner: false }
  | { viewerIsOwner: true; enablePath: string };

type BillingAction =
  | { viewerCanManageCredits?: false }
  | { viewerCanManageCredits: true; billingPath: string };

export type MeetAiRefusal = { fix?: MeetAiFix } & (
  | {
      code: typeof MeetAiRefusalCode.MiraAttendeeLimitReached;
      limit: 'per_person' | 'per_minute' | 'per_meeting';
      canRaise: boolean;
    }
  | ({ code: WorkspaceOptInCode | ProviderRefusalCode } & OwnerAction)
  | ({ code: CreditRefusalCode } & BillingAction & {
        viewerIsOwner?: boolean;
        enablePath?: string;
      })
  | {
      code: Exclude<
        MeetAiRefusalCode,
        | WorkspaceOptInCode
        | CreditRefusalCode
        | ProviderRefusalCode
        | typeof MeetAiRefusalCode.MiraAttendeeLimitReached
      >;
      retryWithNewRequestId?: true;
    }
);

const refusalCodes: ReadonlySet<string> = new Set(
  Object.values(MeetAiRefusalCode)
);
const billingPathPattern =
  /^\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/billing$/i;
const enablePathPattern = /^\/r\/[a-z0-9-]+\?settingsTab=mira$/i;
const aiKeyPathPattern =
  /^https:\/\/tuturuuu\.com\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\?settingsDialog=open&settingsTab=ai_provider_keys$/i;
const fixes = new Set<string>([
  'switch_credit_source',
  'pick_model',
  'top_up',
  'add_workspace_key',
  'contact_admin',
  'retry',
]);

function readOwnerAction(input: object, allowedPath: RegExp): OwnerAction {
  return 'viewerIsOwner' in input &&
    input.viewerIsOwner === true &&
    'enablePath' in input &&
    typeof input.enablePath === 'string' &&
    allowedPath.test(input.enablePath)
    ? { viewerIsOwner: true, enablePath: input.enablePath }
    : { viewerIsOwner: false };
}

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
  const fix =
    'fix' in value && typeof value.fix === 'string' && fixes.has(value.fix)
      ? { fix: value.fix as MeetAiFix }
      : {};
  if (
    code === MeetAiRefusalCode.OwnerMustEnable ||
    code === MeetAiRefusalCode.TermsRequired
  )
    return { code, ...readOwnerAction(value, enablePathPattern), ...fix };
  if (
    code === MeetAiRefusalCode.ProviderNotConfigured ||
    code === MeetAiRefusalCode.ProviderKeyInvalid
  ) {
    const owner = readOwnerAction(value, aiKeyPathPattern);
    return {
      code,
      ...owner,
      fix: owner.viewerIsOwner ? 'add_workspace_key' : 'contact_admin',
    };
  }
  if (
    code === MeetAiRefusalCode.OutOfCredits ||
    code === MeetAiRefusalCode.DailyCreditLimit ||
    code === MeetAiRefusalCode.ModelNotOnPlan
  ) {
    const billing: BillingAction =
      'viewerCanManageCredits' in value &&
      value.viewerCanManageCredits === true &&
      'billingPath' in value &&
      typeof value.billingPath === 'string' &&
      billingPathPattern.test(value.billingPath)
        ? { viewerCanManageCredits: true, billingPath: value.billingPath }
        : { viewerCanManageCredits: false };
    return {
      code,
      ...billing,
      ...(code === MeetAiRefusalCode.OutOfCredits
        ? {}
        : readOwnerAction(value, enablePathPattern)),
      ...(fix.fix === 'top_up' && !billing.viewerCanManageCredits ? {} : fix),
    };
  }
  return 'retryWithNewRequestId' in value &&
    value.retryWithNewRequestId === true
    ? { code, ...fix, retryWithNewRequestId: true }
    : { code, ...fix };
}
