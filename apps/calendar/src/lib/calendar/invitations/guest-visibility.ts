import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { readWorkspaceSecretValues } from '@tuturuuu/utils/workspace-secrets/read';
import type { GuestRow } from './context';

/**
 * Whether the workspace hides member email addresses (the HIDE_MEMBER_EMAIL
 * workspace secret), the same policy the people search applies.
 */
export async function hidesMemberEmails(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  // The shared reader throws on a failed read or an empty workspace ID, so
  // callers fail closed.
  const rows = await readWorkspaceSecretValues(sbAdmin, wsId, [
    'HIDE_MEMBER_EMAIL',
  ]);
  return rows.some((row) => row.value === 'true');
}

/** What a caller may see of member and contact addresses in a workspace. */
export type GuestEmailPolicy = {
  /** The workspace hides member email addresses (HIDE_MEMBER_EMAIL). */
  hideMemberEmail: boolean;
  /** The caller holds view_users_private_info in the workspace. */
  canViewPrivateInfo: boolean;
};

/**
 * Reads the caller's guest email policy. Either read failing throws, so a
 * route answers 500 instead of showing or resolving an address.
 */
export async function loadGuestEmailPolicy(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<GuestEmailPolicy> {
  const [hideMemberEmail, privateInfo] = await Promise.all([
    hidesMemberEmails(sbAdmin, wsId),
    sbAdmin.rpc('has_workspace_permission', {
      p_ws_id: wsId,
      p_user_id: userId,
      p_permission: 'view_users_private_info',
    }),
  ]);
  if (privateInfo.error) throw privateInfo.error;
  return { hideMemberEmail, canViewPrivateInfo: privateInfo.data === true };
}

/**
 * Whether a contact's stored address may be resolved or shown: the people
 * search shows contact emails only to callers with view_users_private_info
 * in a workspace that does not hide member emails.
 */
export function contactEmailsVisible(policy: GuestEmailPolicy) {
  return policy.canViewPrivateInfo && !policy.hideMemberEmail;
}

/**
 * The address a viewer may see for a guest. The viewer always sees their own
 * row. A contact guest shows its address only when contact emails are
 * visible to the viewer. When the workspace hides member emails, a guest
 * linked to a Tuturuuu account (a member or the organizer) shows no address.
 * Typed guests keep the address the organizer typed.
 */
export function visibleGuestEmail(
  guest: Pick<GuestRow, 'email' | 'source' | 'user_id'>,
  viewer: { userId: string } & GuestEmailPolicy
) {
  if (guest.user_id !== null && guest.user_id === viewer.userId)
    return guest.email;
  if (guest.source === 'contact')
    return contactEmailsVisible(viewer) ? guest.email : null;
  if (!viewer.hideMemberEmail) return guest.email;
  return guest.source === 'member' || guest.user_id !== null
    ? null
    : guest.email;
}
