import { nameWithoutEmail } from '@tuturuuu/utils/person-names';

// The part before the "@" may be quoted or hold characters such as ' and =.
const ADDRESS_PATTERN =
  /(?:"[^"\n]*"|[^\s<>()[\]{}"`,;:]+)(?:@|%40)(?:\[[^\]\s]*\]|[^\s<>()[\]{}"'`,;:=]+)/gi;

interface ReportPrivateFields {
  creator_display_name?: string | null;
  creator_email?: string | null;
  creator_full_name?: string | null;
  last_delivery_error?: string | null;
  modifier_display_name?: string | null;
  modifier_email?: string | null;
  modifier_full_name?: string | null;
  user_display_name?: string | null;
  user_email?: string | null;
  user_full_name?: string | null;
  user_note?: string | null;
}

/** Replaces addresses in a stored message, such as a provider error. */
export function hideAddresses(text: string | null | undefined) {
  return text?.replace(ADDRESS_PATTERN, '[hidden]') ?? null;
}

/** A person for viewers without `view_users_private_info`. */
export function hidePersonAddress(
  person:
    | { display_name?: string | null; full_name?: string | null }
    | null
    | undefined
) {
  return {
    display_name: nameWithoutEmail(person?.display_name),
    full_name: nameWithoutEmail(person?.full_name),
  };
}

/** Why a delivery attempt failed, without the stored provider message. */
export function getDeliveryErrorReason(message: string | null | undefined) {
  if (!message) return null;
  return message.includes('email is missing')
    ? 'address_missing'
    : 'sending_failed';
}

/**
 * A report row for viewers without `view_users_private_info`: no email, no
 * private note, and no address in place of a name. `has_user_email` says
 * whether a delivery address is on file. It is for display only; the server
 * looks up the address itself when it sends.
 */
export function hideReportPrivateFields<T extends ReportPrivateFields>(
  report: T
) {
  return {
    ...report,
    creator_display_name: nameWithoutEmail(report.creator_display_name),
    creator_email: null,
    creator_full_name: nameWithoutEmail(report.creator_full_name),
    has_user_email: Boolean(report.user_email?.trim()),
    last_delivery_error: hideAddresses(report.last_delivery_error),
    modifier_display_name: nameWithoutEmail(report.modifier_display_name),
    modifier_email: null,
    modifier_full_name: nameWithoutEmail(report.modifier_full_name),
    user_display_name: nameWithoutEmail(report.user_display_name),
    user_email: null,
    user_full_name: nameWithoutEmail(report.user_full_name),
    user_note: null,
  };
}
