import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { GuestRow } from './context';

/**
 * Whether the workspace hides member email addresses (the HIDE_MEMBER_EMAIL
 * workspace secret), the same policy the people search applies.
 */
export async function hidesMemberEmails(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  const { data, error } = await sbAdmin
    .from('workspace_secrets')
    .select('name')
    .eq('ws_id', wsId)
    .eq('name', 'HIDE_MEMBER_EMAIL')
    .eq('value', 'true')
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/**
 * The address a viewer may see for a guest. When the workspace hides member
 * emails, a guest linked to a Tuturuuu account (a member or the organizer)
 * shows no address, except on the viewer's own row. Guests added by contact
 * or typed email keep the address the organizer supplied.
 */
export function visibleGuestEmail(
  guest: Pick<GuestRow, 'email' | 'source' | 'user_id'>,
  viewer: { userId: string; hideMemberEmail: boolean }
) {
  if (!viewer.hideMemberEmail) return guest.email;
  if (guest.user_id !== null && guest.user_id === viewer.userId)
    return guest.email;
  return guest.source === 'member' || guest.user_id !== null
    ? null
    : guest.email;
}
