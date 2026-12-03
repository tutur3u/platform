import 'server-only';
import {
  MeetAiRefusalCode as Code,
  isPublicMeetAiRefusalCode,
  type MeetAiRefusal,
} from '@tuturuuu/internal-api/meet-ai-refusal';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';
import { encodeRoomCode } from '../../call/lib/room-code';
import { miraAcceptorEligible } from '../workspace-acceptor';
import {
  readMiraWorkspaceOwnerId,
  serverMiraAcceptorChecks,
} from './mira-attestation';

type GenericMeetAiRefusalCode = Exclude<
  MeetAiRefusal['code'],
  typeof Code.MiraAttendeeLimitReached
>;

const legacyCodes: Readonly<Record<string, GenericMeetAiRefusalCode>> = {
  MIRA_DEPLOYMENT_DISABLED: Code.OperatorDisabled,
  MIRA_DEPLOYMENT_UNAVAILABLE: Code.OperatorDisabled,
  MIRA_DRAFT_UNAVAILABLE: Code.OperatorDisabled,
  MIRA_WORKSPACE_DISABLED_UNAVAILABLE: Code.OperatorDisabled,
  MEET_AI_WORKSPACE_NOT_ENABLED: Code.OperatorDisabled,
  MIRA_WORKSPACE_UNAVAILABLE: Code.TermsRequired,
  [Code.OwnerMustEnable]: Code.OwnerMustEnable,
  [Code.TermsRequired]: Code.TermsRequired,
  [Code.ModelNotOnPlan]: Code.ModelNotOnPlan,
  [Code.TemporaryErrorRetry]: Code.TemporaryErrorRetry,
  MEET_AI_TERMS_REQUIRED: Code.TermsRequired,
  MIRA_ACCOUNT_UNAVAILABLE: Code.AccountIneligible,
  MEET_AI_ACCOUNT_UNAVAILABLE: Code.AccountIneligible,
  MIRA_PLAN_REQUIRED: Code.PlanRequired,
  MIRA_CONSENT_REQUIRED: Code.ConsentRequired,
  MIRA_PRIVATE_OFF: Code.ConsentRequired,
  MIRA_ROOM_CONSENT_REQUIRED: Code.ConsentRequired,
  MEET_TRANSCRIPT_CONSENT_REQUIRED: Code.ConsentRequired,
  MEET_SELF_MIRA_REQUIRED: Code.ConsentRequired,
  // A Mira on under another notice, or a per-speaker Allow without its notice
  // evidence, is a consent step, not a temporary failure.
  MIRA_ROOM_NOTICE_MODE_STALE: Code.ConsentRequired,
  MEET_SELF_EVIDENCE_REQUIRED: Code.ConsentRequired,
  MIRA_ACCOUNT_CONFIRMATION_REQUIRED: Code.AccountConfirmationRequired,
  account_confirmation_required: Code.AccountConfirmationRequired,
  ai_consent_required: Code.AiDataConsentRequired,
  MIRA_PRIVATE_JOIN_REQUIRED: Code.MeetingUnavailable,
  MIRA_PRIVATE_RATE_LIMITED: Code.RateLimited,
  MIRA_ATTENDEE_ABSENT: Code.MiraAttendeeAbsent,
  MIRA_ATTENDEE_BUDGET: Code.RoomBudgetReached,
  MIRA_ATTENDEE_ENDED: Code.MiraAttendeeEnded,
  MIRA_ATTENDEE_FORBIDDEN: Code.OwnerMustEnable,
  MIRA_ATTENDEE_MUTED: Code.MiraAttendeeMuted,
  MIRA_ATTENDEE_RATE_LIMITED: Code.RateLimited,
  MIRA_ATTENDEE_REQUEST_REQUIRED: Code.MiraAttendeeRequestRequired,
  MIRA_ATTENDEE_STOPPED: Code.MiraAttendeeStopped,
  MIRA_ATTENDEE_RECOVERY_UNAVAILABLE: Code.MiraAttendeeRecoveryUnavailable,
  MIRA_ATTENDEE_SETTLEMENT_PENDING: Code.TemporaryErrorRetry,
  [Code.ContentFiltered]: Code.ContentFiltered,
  MIRA_PRIVATE_CONTENT_FILTERED: Code.ContentFiltered,
  MIRA_PRIVATE_OUTPUT_LIMIT: Code.OutputLimit,
  MIRA_PRIVATE_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_PROVIDER_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_CONSENT_UNAVAILABLE: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_REQUEST_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_REQUEST_PENDING: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_RECOVERY_UNAVAILABLE: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_BILLING_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_SETTLEMENT_PENDING: Code.TemporaryErrorRetry,
  MIRA_SERVICE_UNAVAILABLE: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_ROOM_UNAVAILABLE: Code.TemporaryErrorRetry,
  MIRA_PROVIDER_UNAVAILABLE: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_MODEL_UNAVAILABLE: Code.ModelUnavailable,
  MEET_AI_MODEL_UNAVAILABLE: Code.ModelUnavailable,
  MEET_AI_MODEL_NOT_ON_PLAN: Code.ModelNotOnPlan,
  MIRA_CREDITS_UNAVAILABLE: Code.OutOfCredits,
  MEET_AI_CREDITS_EXHAUSTED: Code.OutOfCredits,
  MEET_AI_CREDITS_UNAVAILABLE: Code.OutOfCredits,
  MEET_AI_CREDITS_DAILY_LIMIT: Code.DailyCreditLimit,
  INSUFFICIENT_CREDITS: Code.OutOfCredits,
  NO_ALLOCATION: Code.OutOfCredits,
  CREDIT_CHECK_FAILED: Code.TemporaryErrorRetry,
  CREDITS_EXHAUSTED: Code.OutOfCredits,
  MODEL_NOT_ALLOWED: Code.ModelNotOnPlan,
  DAILY_LIMIT_REACHED: Code.DailyCreditLimit,
  MEET_AI_NOT_CONFIGURED: Code.TemporaryErrorRetry,
  MEET_AI_PROVIDER_UNAVAILABLE: Code.TemporaryErrorRetry,
  MEET_AI_PROCESSING_FAILED: Code.TemporaryErrorRetry,
  MEET_AI_CREDIT_CHECK_FAILED: Code.TemporaryErrorRetry,
  MEET_AI_PROVIDER_RATE_LIMITED: Code.RateLimited,
  MEET_AI_PROVIDER_LIMIT: Code.RateLimited,
  MEET_AI_RATE_LIMITED: Code.RateLimited,
};

function isGenericMeetAiRefusalCode(
  code: string
): code is GenericMeetAiRefusalCode {
  return (
    code !== Code.MiraAttendeeLimitReached && isPublicMeetAiRefusalCode(code)
  );
}

/** Protocol-specific faults keep their established code and recovery action. */
export function canDescribeMeetAiRefusal(code: string | undefined) {
  return (
    code === undefined ||
    isGenericMeetAiRefusalCode(code) ||
    Object.hasOwn(legacyCodes, code)
  );
}

export const meetAiRefusalMessages: Readonly<
  Record<MeetAiRefusal['code'], string>
> = {
  owner_must_enable: 'The hosting workspace owner needs to enable Meet AI.',
  terms_required:
    'The hosting workspace owner needs to accept the current Mira terms.',
  room_mira_disabled: 'Room Mira is off in the workspace’s Meeting defaults.',
  out_of_credits:
    'The hosting workspace is out of AI credits for this request.',
  operator_disabled: 'Meet AI is disabled for this workspace.',
  temporary_error_retry: 'Meet AI is temporarily unavailable. Try again.',
  consent_required: 'Consent is required to use Mira.',
  account_confirmation_required: 'Mira account confirmation is required.',
  ai_data_consent_required: 'Mira data consent is required.',
  account_ineligible:
    'This account is not eligible to use Mira in the meeting.',
  plan_required:
    'Mira needs a Pro workspace or a paid Personal plan for this meeting.',
  meeting_unavailable: 'This meeting is unavailable for Mira.',
  rate_limited: 'Meet AI is rate limited. Try again later.',
  daily_credit_limit: 'The workspace has reached its daily AI credit limit.',
  room_budget_reached: 'Mira reached the answer limit for this meeting.',
  mira_attendee_limit_reached: 'Mira reached a room answer limit.',
  mira_attendee_absent: 'Mira is outside the meeting.',
  mira_attendee_muted: 'A room admin has muted Mira.',
  mira_attendee_recovery_unavailable:
    'Mira is temporarily unavailable as a meeting attendee.',
  mira_attendee_stopped: 'Mira stopped this answer.',
  mira_attendee_ended: 'The meeting has ended.',
  mira_attendee_request_required: 'Address Mira as a meeting attendee.',
  content_filtered: 'The response was blocked by the safety filter.',
  output_limit: 'Mira reached its reply limit. Ask for a shorter answer.',
  model_unavailable:
    'The hosting workspace has no eligible model for this request.',
  model_not_on_plan: 'The workspace plan does not include this model.',
  credit_source_revoked: 'Choose an available Meet AI credit source.',
  provider_not_configured: 'A provider key is required for Meet AI.',
};

type Viewer = {
  userId: string;
  workspaceId: string;
  meetingId: string;
  isHost: boolean;
  payerWorkspaceId?: string;
};

export function workspaceOptInErrorCode(optIn?: unknown) {
  if (optIn === 'owner_must_enable') return Code.OwnerMustEnable;
  if (optIn === 'unreadable') return Code.TemporaryErrorRetry;
  return Code.TermsRequired;
}

export async function meetAiRefusal(input: {
  status: number;
  code?: string;
  viewer?: Viewer;
  terminalReceipt?: boolean;
  providerTemporary?: boolean;
}): Promise<MeetAiRefusal> {
  const { viewer, status } = input;
  const mapped =
    input.code && Object.hasOwn(legacyCodes, input.code)
      ? legacyCodes[input.code]
      : input.code && isGenericMeetAiRefusalCode(input.code)
        ? input.code
        : undefined;
  const code =
    mapped ??
    (status === 429
      ? Code.RateLimited
      : status === 401 || status === 403 || status === 404 || status === 410
        ? Code.MeetingUnavailable
        : Code.TemporaryErrorRetry);
  if (code === Code.RoomMiraDisabled) {
    const workspaceId = z.uuid().safeParse(viewer?.workspaceId);
    if (!viewer || !workspaceId.success) return { code };
    const canManage = await Promise.resolve()
      .then(() =>
        getPermissions({
          wsId: workspaceId.data,
          user: { id: viewer.userId, email: null },
        })
      )
      .then(
        (permissions) =>
          !!permissions &&
          !permissions.withoutPermission('manage_workspace_settings')
      )
      .catch(() => false);
    return canManage
      ? {
          code,
          settingsPath: `/${workspaceId.data}/meetings?settingsDialog=open&settingsTab=meet_defaults`,
        }
      : { code };
  }
  if (code === Code.ProviderNotConfigured) return { code };
  if (
    code === Code.OwnerMustEnable ||
    code === Code.TermsRequired ||
    code === Code.OutOfCredits ||
    code === Code.DailyCreditLimit ||
    code === Code.ModelNotOnPlan
  ) {
    const hostSetting =
      code === Code.OwnerMustEnable || code === Code.TermsRequired;
    const workspaceId = z
      .uuid()
      .safeParse(
        hostSetting
          ? viewer?.workspaceId
          : (viewer?.payerWorkspaceId ?? viewer?.workspaceId)
      );
    const meetingId = z.uuid().safeParse(viewer?.meetingId);
    const ownerId =
      viewer && workspaceId.success
        ? await readMiraWorkspaceOwnerId(workspaceId.data).catch(() => null)
        : null;
    // For the workspace terms, a current admin or verified staff account
    // may accept too, in their own name.
    const viewerIsOwner = Boolean(
      viewer &&
      workspaceId.success &&
      (ownerId === viewer.userId ||
        (hostSetting &&
          ownerId !== null &&
          (await miraAcceptorEligible({ actorId: viewer.userId }, ownerId, () =>
            serverMiraAcceptorChecks(workspaceId.data)
          ))))
    );
    const owner =
      viewerIsOwner && meetingId.success
        ? {
            viewerIsOwner: true as const,
            enablePath: `/r/${encodeRoomCode(meetingId.data)}?settingsTab=mira`,
          }
        : { viewerIsOwner: false as const };
    if (code === Code.OwnerMustEnable || code === Code.TermsRequired)
      return { code, ...owner };

    const canManage =
      viewer &&
      workspaceId.success &&
      (await Promise.resolve()
        .then(() =>
          getPermissions({
            wsId: workspaceId.data,
            user: { id: viewer.userId, email: null },
          })
        )
        .then(
          (permissions) =>
            permissions?.containsPermission('manage_subscription') === true
        )
        .catch(() => false));
    const billing =
      workspaceId.success && canManage
        ? {
            viewerCanManageCredits: true as const,
            billingPath: `/${workspaceId.data}/billing`,
          }
        : {};
    if (code === Code.OutOfCredits)
      return { code, ...billing, fix: canManage ? 'top_up' : 'contact_admin' };
    return {
      code,
      ...billing,
      ...owner,
      fix: code === Code.ModelNotOnPlan ? 'pick_model' : 'retry',
    };
  }

  const fix =
    code === Code.CreditSourceRevoked
      ? { fix: 'switch_credit_source' as const }
      : code === Code.ModelUnavailable
        ? {
            fix: input.providerTemporary
              ? ('retry' as const)
              : ('pick_model' as const),
          }
        : code === Code.TemporaryErrorRetry || code === Code.RateLimited
          ? { fix: 'retry' as const }
          : {};
  return input.terminalReceipt || input.code === 'MIRA_PRIVATE_REQUEST_FAILED'
    ? { code, ...fix, retryWithNewRequestId: true }
    : { code, ...fix };
}

export async function roomSearchCreditStep(viewer: Viewer) {
  const refusal = await meetAiRefusal({
    status: 402,
    code: 'MIRA_CREDITS_UNAVAILABLE',
    viewer,
  });
  const billingPath =
    refusal.code === Code.OutOfCredits && refusal.viewerCanManageCredits
      ? refusal.billingPath
      : undefined;
  const progressRefusal: MeetAiRefusal = billingPath
    ? { code: Code.OutOfCredits, viewerCanManageCredits: true, billingPath }
    : { code: Code.OutOfCredits, viewerCanManageCredits: false };
  return {
    type: 'tool_step',
    name: 'google_search',
    status: 'error',
    label: 'search_credits_unavailable',
    refusal: progressRefusal,
  } as const;
}
