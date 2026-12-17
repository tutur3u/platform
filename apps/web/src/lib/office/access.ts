import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import type { OfficeKind, OfficeRole } from '@tuturuuu/internal-api/office';
import { resolveOfficeAccess } from '@tuturuuu/wiki-core/source';
import type { WikiWorkspaceViewer } from '@/lib/wiki/access';
import { OFFICE_ITEM_METADATA, type OfficeItemRow, officeDb } from './db';

/**
 * Office kinds served in every workspace. No workspace flag gates them; each
 * item's visibility, membership and share token decide who may read it.
 */
export const OFFICE_KINDS = [
  'folder',
  'doc',
  'slides',
  'sheet',
] as const satisfies readonly OfficeKind[];

export const officeShareTokenPattern = /^[A-Za-z0-9_-]{43}$/;

function tokenMatches(expected: string | null, supplied: string | null) {
  if (!expected || !supplied) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function getItemRole(
  db: Awaited<ReturnType<typeof officeDb>>,
  itemId: string,
  userId: string | null
): Promise<OfficeRole | null> {
  if (!userId) return null;
  const { data, error } = await db
    .from('office_item_members')
    .select('role')
    .eq('item_id', itemId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data?.role ?? null;
}

export async function loadOfficeItem(
  wsId: string,
  id: string,
  viewer: WikiWorkspaceViewer,
  shareToken: string | null,
  includeContent: boolean
) {
  const db = await officeDb();
  const table = db.from('office_items');
  const query = includeContent
    ? table.select('*')
    : table.select(OFFICE_ITEM_METADATA);
  const { data: item, error } = await query
    .eq('ws_id', wsId)
    .eq('id', id)
    .is('archived_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!item) return null;

  const role = await getItemRole(db, item.id, viewer.userId);
  const access = resolveOfficeAccess(item.visibility, {
    authenticated: viewer.userId !== null,
    workspaceMember: viewer.workspaceMember,
    // "Only me" (restricted) items open to explicit item members only;
    // `manage_documents` does not reach into them.
    canManageDocuments:
      viewer.canManageDocuments && item.visibility !== 'restricted',
    spaceRole: role,
    viaShareToken:
      item.visibility === 'public' &&
      tokenMatches(item.share_token, shareToken),
  });
  if (!access.canRead) return null;
  const memberAccess =
    viewer.userId !== null && (viewer.workspaceMember || role !== null);
  return { item, access, memberAccess };
}

export function serializeOfficeItem({ share_token, ...item }: OfficeItemRow) {
  return { ...item, has_share_link: share_token !== null };
}
