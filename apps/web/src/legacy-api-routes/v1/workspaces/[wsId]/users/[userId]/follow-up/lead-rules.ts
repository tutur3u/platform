import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type LeadRefusal = 'not_a_guest' | 'no_threshold' | 'below_threshold';

/**
 * The conditions the database sets for a lead record, read before the email
 * goes out: the person is a guest and has attended at least as often as the
 * workspace asks for. Returns null when the person qualifies.
 */
export async function findLeadRefusal(
  sbAdmin: TypedSupabaseClient,
  { userId, wsId }: { userId: string; wsId: string }
): Promise<LeadRefusal | null> {
  const [guest, settings, attendance] = await Promise.all([
    sbAdmin.rpc('is_user_guest', { user_uuid: userId }),
    sbAdmin
      .from('workspace_settings')
      .select('guest_user_checkup_threshold')
      .eq('ws_id', wsId)
      .maybeSingle(),
    sbAdmin
      .from('user_group_attendance')
      .select('group_id, workspace_user_groups!inner(ws_id)', {
        count: 'exact',
        head: true,
      })
      .eq('user_id', userId)
      .eq('workspace_user_groups.ws_id', wsId)
      .in('status', ['PRESENT', 'LATE']),
  ]);

  const error = guest.error || settings.error || attendance.error;
  if (error) throw error;

  if (!guest.data) return 'not_a_guest';

  const threshold = settings.data?.guest_user_checkup_threshold;
  if (threshold === null || threshold === undefined) return 'no_threshold';

  return (attendance.count ?? 0) < threshold ? 'below_threshold' : null;
}
