import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types/db';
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
import {
  holdsManageDocumentsByGrant,
  isPublicDocsSpace,
} from './publish-grant';

/** Workspace-level facts for one viewer, computed once per request. */
export interface WikiWorkspaceViewer {
  userId: string | null;
  workspaceMember: boolean;
  canManageDocuments: boolean;
  /**
   * `manage_documents` held as creator or through a role, not by a workspace
   * default. Set by `withPublishGrant` for the public docs space only.
   */
  manageDocumentsByGrant?: boolean;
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
  /** Verified app session for membership and permission checks. */
  principal?: {
    user: { id: string; email: string | null };
    supabase: SupabaseClient<Database>;
  };
}): Promise<WikiWorkspaceViewer> {
  if (!userId)
    return { userId: null, workspaceMember: false, canManageDocuments: false };
  if (principal && principal.user.id !== userId)
    throw new WikiAccessError(401, 'Unauthorized');
  const supabase = principal?.supabase ?? (await createClient(request));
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
    ...(principal ? { user: principal.user } : request && { request }),
  });
  return {
    userId,
    workspaceMember: true,
    canManageDocuments: Boolean(
      permissions?.containsPermission('manage_documents')
    ),
  };
}

/**
 * Adds the publishing grant to the viewer when `space` is the public docs space.
 * No other space or app depends on that lookup, and when it fails only explicit
 * space roles apply.
 */
export async function withPublishGrant(
  viewer: WikiWorkspaceViewer,
  space: Pick<WikiSpaceRow, 'ws_id' | 'slug'>
): Promise<WikiWorkspaceViewer> {
  if (
    !viewer.userId ||
    !viewer.canManageDocuments ||
    !isPublicDocsSpace(space.ws_id, space.slug)
  )
    return viewer;
  return {
    ...viewer,
    manageDocumentsByGrant: await holdsManageDocumentsByGrant(
      space.ws_id,
      viewer.userId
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
  space: Pick<
    WikiSpaceRow,
    'ws_id' | 'slug' | 'visibility' | 'share_token' | 'archived_at'
  >,
  viewer: WikiWorkspaceViewer,
  role: WikiSpaceRole | null,
  shareToken?: string | null
): WikiSpaceAccess {
  const access = resolveWikiSpaceAccess(space.visibility, {
    authenticated: viewer.userId !== null,
    workspaceMember: viewer.workspaceMember,
    canManageDocuments: isPublicDocsSpace(space.ws_id, space.slug)
      ? viewer.manageDocumentsByGrant === true
      : viewer.canManageDocuments,
    spaceRole: role,
    viaShareToken:
      space.visibility === 'public' &&
      tokenMatches(space.share_token, shareToken),
  });
  // Archived spaces are visible to managers only (for restore).
  if (space.archived_at && !access.canManage)
    return { canRead: false, canEdit: false, canManage: false };
  if (isPublicDocsSpace(space.ws_id, space.slug))
    return {
      ...access,
      canEdit: access.canEdit && (role === 'admin' || role === 'editor'),
    };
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
  const access = wikiSpaceAccessFor(
    space,
    await withPublishGrant(viewer, space),
    spaceRole,
    shareToken
  );
  return access.canRead ? { space, access, spaceRole } : null;
}
