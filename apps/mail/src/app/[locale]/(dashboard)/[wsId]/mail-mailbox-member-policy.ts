import type {
  MailMailbox,
  MailMailboxMember,
  MailMailboxRole,
} from '@tuturuuu/internal-api';
import { knownErrorCode } from './mail-shared-mailbox-model';

export type MemberPolicyMailbox = Pick<
  MailMailbox,
  'groupPolicy' | 'role' | 'type'
>;

/** Server refusals a membership change can return, in display order. */
export const MEMBER_ERROR_CODES = [
  'forbidden',
  'last_catch_all_reader',
  'last_manager',
  'last_member',
  'last_owner',
  'target_ineligible',
] as const;
export type MemberErrorCode = (typeof MEMBER_ERROR_CODES)[number];

/** Why a removal or role change is refused before it reaches the server. */
export type MemberGuard = 'last_manager' | 'last_member' | 'last_owner';

const MANAGER_ROLES: ReadonlySet<MailMailboxRole> = new Set(['owner', 'admin']);

/**
 * A plain shared mailbox (not a group mailbox) uses the shared role labels:
 * `sender` reads and replies, `viewer` is read-only.
 */
export function usesSharedRoleLabels(mailbox: MemberPolicyMailbox) {
  return mailbox.type === 'shared' && !mailbox.groupPolicy;
}

export function canManageMembers(mailbox: MemberPolicyMailbox) {
  return MANAGER_ROLES.has(mailbox.role);
}

/** Only an owner of a shared mailbox may look people up to add them. */
export function canSearchCandidates(mailbox: MemberPolicyMailbox) {
  return mailbox.type === 'shared' && mailbox.role === 'owner';
}

/** Roles the current actor may grant, most privileged first. */
export function assignableRoles(
  mailbox: MemberPolicyMailbox
): MailMailboxRole[] {
  if (!canManageMembers(mailbox)) return [];
  if (usesSharedRoleLabels(mailbox) && mailbox.role === 'owner')
    return ['owner', 'admin', 'sender', 'viewer'];
  return ['admin', 'sender', 'viewer'];
}

/** New members of a shared mailbox can read and reply by default. */
export function defaultMemberRole(
  mailbox: MemberPolicyMailbox
): MailMailboxRole {
  return usesSharedRoleLabels(mailbox) ? 'sender' : 'viewer';
}

/** Whether the actor may change this member's role or remove them at all. */
export function canEditMember(
  mailbox: MemberPolicyMailbox,
  member: Pick<MailMailboxMember, 'role'>
) {
  if (!canManageMembers(mailbox)) return false;
  if (member.role !== 'owner') return true;
  return usesSharedRoleLabels(mailbox) && mailbox.role === 'owner';
}

function counts(members: Pick<MailMailboxMember, 'role'>[]) {
  let owners = 0;
  let managers = 0;
  for (const { role } of members) {
    if (role === 'owner') owners += 1;
    if (MANAGER_ROLES.has(role)) managers += 1;
  }
  return { managers, owners, total: members.length };
}

/** Invariant that keeps this member in place on a shared mailbox, if any. */
export function removalGuard(
  mailbox: MemberPolicyMailbox,
  members: Pick<MailMailboxMember, 'role'>[],
  member: Pick<MailMailboxMember, 'role'>
): MemberGuard | null {
  if (mailbox.type !== 'shared') return null;
  const { managers, owners, total } = counts(members);
  if (total <= 1) return 'last_member';
  if (member.role === 'owner' && owners <= 1) return 'last_owner';
  if (MANAGER_ROLES.has(member.role) && managers <= 1) return 'last_manager';
  return null;
}

/** Invariant broken by moving this member to `next`, if any. */
export function roleChangeGuard(
  mailbox: MemberPolicyMailbox,
  members: Pick<MailMailboxMember, 'role'>[],
  member: Pick<MailMailboxMember, 'role'>,
  next: MailMailboxRole
): MemberGuard | null {
  if (mailbox.type !== 'shared' || next === member.role) return null;
  const { managers, owners } = counts(members);
  if (member.role === 'owner' && owners <= 1) return 'last_owner';
  if (
    MANAGER_ROLES.has(member.role) &&
    !MANAGER_ROLES.has(next) &&
    managers <= 1
  )
    return 'last_manager';
  return null;
}

export function memberErrorCode(error: unknown): MemberErrorCode | null {
  return knownErrorCode(error, MEMBER_ERROR_CODES);
}
