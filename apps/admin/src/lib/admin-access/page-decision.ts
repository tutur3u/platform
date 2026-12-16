import {
  INTERNAL_WORKSPACE_SLUG,
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import {
  type AdminAccessGrant,
  type AdminAccessSectionId,
  adminAccessHomePath,
  adminAccessSectionForPage,
  findAdminAccessGrant,
} from './sections';

export type AdminAccessPageDecision =
  | { kind: 'allow'; section: AdminAccessSectionId }
  | { kind: 'redirect'; section: AdminAccessSectionId | null; to: string };

/**
 * Where a grantee (an account that is not a root administrator but holds
 * active grants) may go. Pages of a readable granted section are allowed;
 * every other page, including the overview, redirects to their first section
 * so nothing outside their grants renders.
 */
export function decideGranteePage(
  pathname: string,
  grants: readonly AdminAccessGrant[],
  now: Date = new Date()
): AdminAccessPageDecision | null {
  const home = adminAccessHomePath(INTERNAL_WORKSPACE_SLUG, grants, now);
  if (!home) return null;

  const [wsSlug] = pathname.split('/').filter(Boolean);
  const section = adminAccessSectionForPage(pathname);
  if (
    wsSlug &&
    resolveWorkspaceId(wsSlug) === ROOT_WORKSPACE_ID &&
    section &&
    findAdminAccessGrant(grants, section, 'read', now)
  ) {
    return { kind: 'allow', section };
  }
  return { kind: 'redirect', section, to: home };
}
