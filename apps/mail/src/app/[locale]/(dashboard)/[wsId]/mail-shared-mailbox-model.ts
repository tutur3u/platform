import type {
  MailBootstrapResponse,
  MailMailbox,
} from '@tuturuuu/internal-api';

export const SHARED_MAILBOX_DOMAIN = 'tuturuuu.com';
const LOCAL_PART = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/u;
const MAX_LOCAL_PART = 64;
export const MAX_DISPLAY_NAME = 160;

export type SharedMailboxAddressResult =
  | { address: string; kind: 'valid'; localPart: string }
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'too_long' }
  | { kind: 'wrong_domain' };

/**
 * Accepts a local part (`security`) or a full `@tuturuuu.com` address and
 * returns the address the server validates, lower-cased and trimmed.
 */
export function parseSharedMailboxAddress(
  input: string
): SharedMailboxAddressResult {
  const value = input.trim().toLowerCase();
  if (!value) return { kind: 'empty' };
  const at = value.lastIndexOf('@');
  const localPart = at === -1 ? value : value.slice(0, at);
  if (at !== -1 && value.slice(at + 1) !== SHARED_MAILBOX_DOMAIN)
    return { kind: 'wrong_domain' };
  if (!localPart || !LOCAL_PART.test(localPart)) return { kind: 'invalid' };
  if (localPart.length > MAX_LOCAL_PART) return { kind: 'too_long' };
  return {
    address: `${localPart}@${SHARED_MAILBOX_DOMAIN}`,
    kind: 'valid',
    localPart,
  };
}

export const CREATE_ERROR_CODES = [
  'account_owns_address',
  'address_exists',
  'address_reserved',
  'domain_unavailable',
  'forbidden',
  'invalid_address',
  'invalid_display_name',
] as const;
export type CreateSharedMailboxErrorCode = (typeof CREATE_ERROR_CODES)[number];

export const DELETE_ERROR_CODES = [
  'catch_all_target',
  'employee_mailbox',
  'forbidden',
  'not_found',
  'not_shared_mailbox',
] as const;
export type DeleteSharedMailboxErrorCode = (typeof DELETE_ERROR_CODES)[number];

/** Known server refusal code on an internal API error, or `null`. */
export function knownErrorCode<Code extends string>(
  error: unknown,
  codes: readonly Code[]
): Code | null {
  if (!error || typeof error !== 'object') return null;
  const { code, status } = error as { code?: unknown; status?: unknown };
  if (typeof code === 'string' && (codes as readonly string[]).includes(code))
    return code as Code;
  if (status === 403 && (codes as readonly string[]).includes('forbidden'))
    return 'forbidden' as Code;
  return null;
}

/** Adds a created mailbox to the cached discovery list so it is selectable. */
export function withCreatedMailbox(
  data: MailBootstrapResponse | undefined,
  mailbox: MailMailbox
): MailBootstrapResponse | undefined {
  if (!data || data.mailboxes.some(({ id }) => id === mailbox.id)) return data;
  return { ...data, mailboxes: [...data.mailboxes, mailbox] };
}

export function withoutMailbox(
  data: MailBootstrapResponse | undefined,
  mailboxId: string
): MailBootstrapResponse | undefined {
  if (!data) return data;
  return {
    ...data,
    mailboxes: data.mailboxes.filter(({ id }) => id !== mailboxId),
  };
}

/** Personal mailbox first, then shared mailboxes in discovery order. */
export function sidebarMailboxes(mailboxes: MailMailbox[]) {
  return [
    ...mailboxes.filter(({ type }) => type === 'personal'),
    ...mailboxes.filter(({ type }) => type !== 'personal'),
  ];
}

export function formatUnreadCount(count: number) {
  return count > 99 ? '99+' : String(count);
}
