import 'server-only';
import {
  MeetAiRefusalCode as Code,
  type MeetAiRefusal,
} from '@tuturuuu/internal-api/meet-ai-refusal';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';
import { encodeRoomCode } from '../../call/lib/room-code';
import { readMiraWorkspaceOwnerId } from './mira-attestation';

const legacyCodes: Readonly<
  Record<
    string,
    Exclude<MeetAiRefusal['code'], typeof Code.MiraAttendeeLimitReached>
  >
> = {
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
  MIRA_CONSENT_REQUIRED: Code.ConsentRequired,
  MIRA_PRIVATE_OFF: Code.ConsentRequired,
  MIRA_ROOM_CONSENT_REQUIRED: Code.ConsentRequired,
  MEET_TRANSCRIPT_CONSENT_REQUIRED: Code.ConsentRequired,
  MEET_SELF_MIRA_REQUIRED: Code.ConsentRequired,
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
  MIRA_PRIVATE_CONTENT_FILTERED: Code.ContentFiltered,
  MIRA_PRIVATE_OUTPUT_LIMIT: Code.OutputLimit,
  MIRA_PRIVATE_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_PROVIDER_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_CONSENT_UNAVAILABLE: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_REQUEST_FAILED: Code.TemporaryErrorRetry,
  MIRA_PRIVATE_REQUEST_PENDING: Code.TemporaryErrorRetry,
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

/** Protocol-specific faults keep their established code and recovery action. */
export function canDescribeMeetAiRefusal(code: string | undefined) {
  return code === undefined || Object.hasOwn(legacyCodes, code);
}

export const meetAiRefusalMessages: Readonly<
  Record<MeetAiRefusal['code'], string>
> = {
  owner_must_enable: 'The hosting workspace owner needs to enable Meet AI.',
  terms_required:
    'The hosting workspace owner needs to accept the current Mira terms.',
  out_of_credits:
    'The hosting workspace is out of AI credits for this request.',
  operator_disabled: 'Meet AI is disabled for this workspace.',
  temporary_error_retry: 'Meet AI is temporarily unavailable. Try again.',
  consent_required: 'Consent is required to use Mira.',
  account_confirmation_required: 'Mira account confirmation is required.',
  ai_data_consent_required: 'Mira data consent is required.',
  account_ineligible:
    'This account is not eligible to use Mira in the meeting.',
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
};

type Viewer = {
  userId: string;
  workspaceId: string;
  meetingId: string;
  isHost: boolean;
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
}): Promise<MeetAiRefusal> {
  const { viewer, status } = input;
  const mapped =
    input.code && Object.hasOwn(legacyCodes, input.code)
      ? legacyCodes[input.code]
      : undefined;
  const code =
    mapped ??
    (status === 429
      ? Code.RateLimited
      : status === 401 || status === 403 || status === 404 || status === 410
        ? Code.MeetingUnavailable
        : Code.TemporaryErrorRetry);
  if (
    code === Code.OwnerMustEnable ||
    code === Code.TermsRequired ||
    code === Code.ModelNotOnPlan ||
    code === Code.OutOfCredits
  ) {
    const workspaceId = z.uuid().safeParse(viewer?.workspaceId);
    if (code === Code.OutOfCredits) {
      if (!viewer || !workspaceId.success) return { code };
      const canManageCredits = await getPermissions({
        wsId: workspaceId.data,
        user: { id: viewer.userId, email: null },
      })
        .then(
          (permissions) =>
            permissions?.containsPermission('manage_subscription') === true
        )
        .catch(() => false);
      if (!canManageCredits) return { code };
      return {
        code,
        viewerCanManageCredits: true,
        billingPath: `/${workspaceId.data}/billing`,
      };
    }
    const meetingId = z.uuid().safeParse(viewer?.meetingId);
    const viewerIsOwner = Boolean(
      viewer &&
      workspaceId.success &&
      (await readMiraWorkspaceOwnerId(workspaceId.data).catch(() => null)) ===
        viewer.userId
    );
    return viewerIsOwner && meetingId.success
      ? {
          code,
          viewerIsOwner: true,
          enablePath: `/r/${encodeRoomCode(meetingId.data)}?settingsTab=mira`,
        }
      : { code, viewerIsOwner: false };
  }
  return input.terminalReceipt || input.code === 'MIRA_PRIVATE_REQUEST_FAILED'
    ? { code, retryWithNewRequestId: true }
    : { code };
}
