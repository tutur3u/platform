import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import type { OfficeKind, OfficeRole } from '@tuturuuu/internal-api/office';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { resolveOfficeAccess } from '@tuturuuu/wiki-core/source';
import type { WikiWorkspaceViewer } from '@/lib/wiki/access';
import { OFFICE_ITEM_METADATA, type OfficeItemRow, officeDb } from './db';

const flags = {
  folder: 'ENABLE_DOCS',
  doc: 'ENABLE_DOCS',
  slides: 'ENABLE_SLIDES',
  sheet: 'ENABLE_SHEETS',
} as const;

export function officeKindEnabled(wsId: string, kind: OfficeKind) {
  return getFeatureFlag(wsId, flags[kind]);
}

export async function enabledOfficeKinds(wsId: string, kind?: OfficeKind) {
  const candidates = kind ? [kind] : (Object.keys(flags) as OfficeKind[]);
  const enabled = new Map(
    await Promise.all(
      [...new Set(candidates.map((candidate) => flags[candidate]))].map(
        async (flag) => [flag, await getFeatureFlag(wsId, flag)] as const
      )
    )
  );
  return candidates.filter((candidate) => enabled.get(flags[candidate]));
}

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
    canManageDocuments: viewer.canManageDocuments,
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
