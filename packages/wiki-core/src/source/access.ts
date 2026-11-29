/**
 * Shared Office item and Wiki space access decisions. The server computes the viewer facts and this
 * pure function decides; API routes and server pages must call it for every
 * read and write (the private.wiki_* tables are deny-all for client roles).
 *
 * - `workspace`: workspace members, plus explicitly invited space members.
 * - `restricted`: invited space members only (plus workspace document
 *   managers, who administer every space in their workspace).
 * - `authenticated`: any signed-in account can read. Use sparingly.
 * - `public`: anyone holding the space's share link can read.
 *
 * Writes need an editor/admin space role, or workspace membership with the
 * `manage_documents` permission. Managing sharing needs a space admin role or
 * `manage_documents`.
 */
export const wikiSpaceVisibilities = [
  'workspace',
  'restricted',
  'authenticated',
  'public',
] as const;
export type WikiSpaceVisibility = (typeof wikiSpaceVisibilities)[number];

export const wikiSpaceRoles = ['viewer', 'editor', 'admin'] as const;
export type WikiSpaceRole = (typeof wikiSpaceRoles)[number];

export interface WikiViewerFacts {
  /** A signed-in user id is present. */
  authenticated: boolean;
  /** The viewer is a member of the space's workspace. */
  workspaceMember: boolean;
  /** The viewer holds `manage_documents` in the space's workspace. */
  canManageDocuments: boolean;
  /** Explicit role on the item or space, if any. */
  spaceRole: WikiSpaceRole | null;
  /** The request presented this space's valid share token. */
  viaShareToken?: boolean;
}

export interface WikiSpaceAccess {
  canRead: boolean;
  canEdit: boolean;
  canManage: boolean;
}

const none: WikiSpaceAccess = {
  canRead: false,
  canEdit: false,
  canManage: false,
};

export function resolveOfficeAccess(
  visibility: WikiSpaceVisibility,
  viewer: WikiViewerFacts
): WikiSpaceAccess {
  const manager =
    viewer.authenticated && viewer.workspaceMember && viewer.canManageDocuments;
  const role = viewer.authenticated ? viewer.spaceRole : null;
  const canManage = manager || role === 'admin';
  const canEdit = canManage || role === 'editor';

  let canRead = canEdit || role === 'viewer';
  if (!canRead) {
    switch (visibility) {
      case 'workspace':
        canRead = viewer.authenticated && viewer.workspaceMember;
        break;
      case 'restricted':
        canRead = false;
        break;
      case 'authenticated':
        canRead = viewer.authenticated;
        break;
      case 'public':
        canRead =
          viewer.viaShareToken === true ||
          (viewer.authenticated && viewer.workspaceMember);
        break;
      default:
        return none;
    }
  }
  if (!canRead) return none;
  return { canRead, canEdit, canManage };
}

export const resolveWikiSpaceAccess = resolveOfficeAccess;
