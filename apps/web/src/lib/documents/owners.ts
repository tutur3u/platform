import 'server-only';
import type { DocumentsRequestAuth } from './authorize';
import type { DocumentOwner } from './present';

/**
 * Display names of document owners, never their email. A browser session
 * reads profiles through the viewer's row-level security, so a former member
 * the policy hides stays hidden. A Docs app session uses a service client, so
 * it first narrows the owners to current members of the workspace.
 */
export async function loadDocumentOwners(
  auth: Pick<DocumentsRequestAuth, 'appSession' | 'supabase' | 'wsId'>,
  ownerIds: readonly string[]
): Promise<DocumentOwner[] | null> {
  if (ownerIds.length === 0) return [];
  let visible = [...ownerIds];
  if (auth.appSession) {
    const { data, error } = await auth.supabase
      .from('workspace_members')
      .select('user_id')
      .eq('ws_id', auth.wsId)
      .in('user_id', visible);
    if (error) {
      console.error('Error scoping document owners:', error.message);
      return null;
    }
    const members = new Set((data ?? []).map((row) => row.user_id));
    visible = visible.filter((id) => members.has(id));
    if (visible.length === 0) return [];
  }
  const { data, error } = await auth.supabase
    .from('user_private_details')
    .select('user_id, full_name')
    .in('user_id', visible);
  if (error) {
    console.error('Error loading document owners:', error.message);
    return null;
  }
  return data ?? [];
}
