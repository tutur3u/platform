import type { MeetAiRefusal } from './refusal-types';

/** Message keys under `meet.ai_refusal`. */
export type RefusalMessageKey =
  | 'out_of_credits_manager'
  | 'out_of_credits_member'
  | 'owner_must_enable_owner'
  | 'owner_must_enable_member'
  | 'terms_required_owner'
  | 'terms_required_member'
  | 'room_mira_disabled'
  | 'operator_disabled'
  | 'temporary_error_retry'
  | 'consent_required'
  | 'account_confirmation_required'
  | 'ai_data_consent_required'
  | 'account_ineligible'
  | 'plan_required'
  | 'meeting_unavailable'
  | 'rate_limited'
  | 'content_filtered'
  | 'output_limit'
  | 'model_unavailable'
  | 'credit_source_revoked'
  | 'room_budget_reached'
  | 'mira_attendee_absent'
  | 'mira_attendee_muted'
  | 'mira_attendee_stopped'
  | 'mira_attendee_ended'
  | 'mira_attendee_limit_reached'
  | 'mira_attendee_recovery_unavailable'
  | 'mira_attendee_request_required'
  | 'provider_not_configured'
  | 'daily_credit_limit_manager'
  | 'daily_credit_limit_member'
  | 'model_not_on_plan_owner'
  | 'model_not_on_plan_member'
  | 'credit_source_revoked_host';

export type RefusalAction =
  | 'top_up'
  | 'enable'
  | 'copy_link'
  | 'accept_terms'
  | 'open_meet_settings'
  | 'consent'
  | 'confirm_account'
  | 'data_consent'
  | 'retry'
  | 'request_attendee'
  | 'pick_model'
  | 'switch_source'
  | 'request_fix'
  | null;

/**
 * The line and the one action a refusal shows the viewer. Billing appears
 * only when the host workspace gave this viewer a billing link.
 */
/**
 * `canSwitchSource`: the surface can change the meeting credit source, so a
 * revoked source shows the host line and the switch action.
 */
export function refusalPresentation(
  refusal: MeetAiRefusal,
  { canSwitchSource = false }: { canSwitchSource?: boolean } = {}
): {
  key: RefusalMessageKey;
  action: RefusalAction;
} {
  switch (refusal.code) {
    case 'credit_source_revoked':
      return canSwitchSource
        ? { key: 'credit_source_revoked_host', action: 'switch_source' }
        : { key: 'credit_source_revoked', action: null };
    case 'out_of_credits':
      return refusal.billingPath && refusal.viewerCanManageCredits
        ? { key: 'out_of_credits_manager', action: 'top_up' }
        : { key: 'out_of_credits_member', action: null };
    case 'owner_must_enable':
      // Turning Mira on means accepting the current workspace terms. The
      // owner, an admin or staff can; everyone else asks them in the room.
      return refusal.viewerIsOwner
        ? { key: 'owner_must_enable_owner', action: 'accept_terms' }
        : { key: 'owner_must_enable_member', action: 'request_fix' };
    case 'terms_required':
      return refusal.viewerIsOwner
        ? { key: 'terms_required_owner', action: 'accept_terms' }
        : { key: 'terms_required_member', action: 'request_fix' };
    case 'room_mira_disabled':
      return {
        key: refusal.code,
        action: refusal.settingsPath ? 'open_meet_settings' : null,
      };
    case 'consent_required':
      return { key: 'consent_required', action: 'consent' };
    case 'account_confirmation_required':
      return {
        key: 'account_confirmation_required',
        action: 'confirm_account',
      };
    case 'ai_data_consent_required':
      return { key: 'ai_data_consent_required', action: 'data_consent' };
    case 'daily_credit_limit':
      return refusal.billingPath && refusal.viewerCanManageCredits
        ? { key: 'daily_credit_limit_manager', action: 'top_up' }
        : { key: 'daily_credit_limit_member', action: null };
    case 'model_not_on_plan':
      return refusal.viewerIsOwner
        ? { key: 'model_not_on_plan_owner', action: 'pick_model' }
        : { key: 'model_not_on_plan_member', action: null };
    case 'provider_not_configured':
      return { key: 'provider_not_configured', action: null };
    case 'mira_attendee_request_required':
      return { key: refusal.code, action: 'request_attendee' };
    case 'mira_attendee_recovery_unavailable':
    case 'temporary_error_retry':
    case 'rate_limited':
    case 'model_unavailable':
      return { key: refusal.code, action: 'retry' };
    default:
      return { key: refusal.code, action: null };
  }
}
