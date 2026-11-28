import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';

export async function checkMeetQaEntitlement(
  meetingId: string,
  admin?: { rpc: unknown }
): Promise<'allowed' | 'denied' | 'unavailable'> {
  try {
    const db = admin ?? (await createAdminClient({ noCookie: true }));
    const { data, error } = await (
      db as unknown as {
        rpc(
          name: 'can_join_upskii_qa_live_class',
          args: { p_meeting_id: string }
        ): PromiseLike<{ data: unknown; error: unknown }>;
      }
    ).rpc('can_join_upskii_qa_live_class', { p_meeting_id: meetingId });
    if (error || typeof data !== 'boolean') return 'unavailable';
    return data ? 'allowed' : 'denied';
  } catch {
    return 'unavailable';
  }
}
