import 'server-only';

import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import {
  resolveWikiSpaceAccess,
  type WikiSpaceAccess,
  type WikiSpaceRole,
} from '@tuturuuu/wiki-core/source';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { timingSafeEqual } from 'node:crypto';
import { type WikiSpaceRow, wikiDb } from './db';

/** Workspace-level facts for one viewer, computed once per request. */
export interface WikiWorkspaceViewer {
  userId: string | null;
  workspaceMember: boolean;
  canManageDocuments: boolean;
}

export class WikiAccessError extends Error {
  constructor(
    readonly status: 401 | 403 | 404 | 500,
    message: string
  ) {
    super(message);
  }
}

/**
 * Resolves membership and `manage_documents` for `userId` in `wsId`.
 * Lookup failures throw (fail closed) instead of downgrading to "no access".
 */
export async function loadWikiWorkspaceViewer({
  wsId,
  userId,
  request,
  principal,
}: {
  wsId: string;
  userId: string | null;
  request?: Request;
  /**
   * A user verified by an app-session bearer. Membership and permissions are
   * then read for this id with the admin client, since no cookie session
   * exists to scope a request client.
   */
  principal?: { id: string; email: string | null };
}): Promise<WikiWorkspaceViewer> {
  if (!userId)
    return { userId: null, workspaceMember: false, canManageDocuments: false };
  if (principal && principal.id !== userId)
    throw new WikiAccessError(401, 'Unauthorized');
  const supabase = principal
    ? await createAdminClient({ noCookie: true })
    : await createClient(request);
  const membership = await verifyWorkspaceMembershipType({
    wsId,
    userId,
    supabase,
  });
  if (membership.error === 'membership_lookup_failed')
    throw new WikiAccessError(500, 'Failed to verify workspace access');
  if (!membership.ok)
    return { userId, workspaceMember: false, canManageDocuments: false };
  const permissions = await getPermissions({
    wsId,
    ...(principal ? { user: principal } : request && { request }),
  });
  return {
    userId,
    workspaceMember: true,
    canManageDocuments: Boolean(
      permissions?.containsPermission('manage_documents')
    ),
  };
}

export async function loadWikiSpaceRoles(
  userId: string | null,
  spaceIds: readonly string[]
): Promise<Map<string, WikiSpaceRole>> {
  const roles = new Map<string, WikiSpaceRole>();
  if (!userId || spaceIds.length === 0) return roles;
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_space_members')
    .select('space_id, role')
    .eq('user_id', userId)
    .in('space_id', [...spaceIds]);
  if (error) {
    console.error('Wiki space role lookup failed', error.code);
    throw new WikiAccessError(500, 'Failed to verify wiki access');
  }
  for (const row of data ?? []) roles.set(row.space_id, row.role);
  return roles;
}

function tokenMatches(expected: string | null, given?: string | null) {
  if (!expected || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function wikiSpaceAccessFor(
  space: Pick<WikiSpaceRow, 'visibility' | 'share_token' | 'archived_at'>,
  viewer: WikiWorkspaceViewer,
  role: WikiSpaceRole | null,
  shareToken?: string | null
): WikiSpaceAccess {
  const access = resolveWikiSpaceAccess(space.visibility, {
    authenticated: viewer.userId !== null,
    workspaceMember: viewer.workspaceMember,
    canManageDocuments: viewer.canManageDocuments,
    spaceRole: role,
    viaShareToken:
      space.visibility === 'public' &&
      tokenMatches(space.share_token, shareToken),
  });
  // Archived spaces are visible to managers only (for restore).
  if (space.archived_at && !access.canManage)
    return { canRead: false, canEdit: false, canManage: false };
  return access;
}

/**
 * Loads a space by workspace + slug and the viewer's access to it. Returns
 * null for both "missing" and "no read access" so callers never leak which.
 */
export async function loadWikiSpaceForViewer({
  wsId,
  slug,
  viewer,
  shareToken,
}: {
  wsId: string;
  slug: string;
  viewer: WikiWorkspaceViewer;
  shareToken?: string | null;
}): Promise<{
  space: WikiSpaceRow;
  access: WikiSpaceAccess;
  spaceRole: WikiSpaceRole | null;
} | null> {
  const db = await wikiDb();
  const { data: space, error } = await db
    .from('wiki_spaces')
    .select('*')
    .eq('ws_id', wsId)
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error('Wiki space lookup failed', error.code);
    throw new WikiAccessError(500, 'Failed to load wiki space');
  }
  if (!space) return null;
  const roles = await loadWikiSpaceRoles(viewer.userId, [space.id]);
  const spaceRole = roles.get(space.id) ?? null;
  const access = wikiSpaceAccessFor(space, viewer, spaceRole, shareToken);
  return access.canRead ? { space, access, spaceRole } : null;
}
