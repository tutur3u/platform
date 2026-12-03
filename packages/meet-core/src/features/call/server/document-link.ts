import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { MeetCallAccessError } from '../lib/call-access';
import type { SignedInMeetCallAccess } from './room-service';

/**
 * The workspace Document that keeps a meeting's shared document, for people
 * who may open it in Documents: workspace members with `manage_documents`,
 * the permission the Documents app requires. Everyone else, and a meeting
 * that never opened its document, gets `null`. It only reads; it never
 * creates the document.
 */
export async function readMeetingDocumentLink(
  access: SignedInMeetCallAccess
): Promise<{ documentId: string | null }> {
  if (!access.canReadWorkspace) return { documentId: null };
  const permissions = await getPermissions({
    wsId: access.meeting.ws_id,
    user: access.user,
  });
  if (!permissions || permissions.withoutPermission('manage_documents'))
    return { documentId: null };
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin
    .schema('private')
    .from('meeting_documents')
    .select('document_id')
    .eq('meeting_id', access.meeting.id)
    .maybeSingle();
  if (error)
    throw new MeetCallAccessError(503, 'Document storage is unavailable');
  return { documentId: data?.document_id ?? null };
}
