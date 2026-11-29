import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAppSessionClaimsFromRequest } from '@tuturuuu/auth/app-session';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types/db';
import { checkUserSuspension } from '@tuturuuu/utils/abuse-protection/user-suspension';
import { NextResponse } from 'next/server';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
  WorkspaceNotFoundError,
} from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';

/** App session key of the Docs satellite (`apps/docs-app`). */
export const DOCS_APP_TARGET = 'docs-app';

export type DocumentsRequestAuth = {
  wsId: string;
  userId: string;
  supabase: SupabaseClient<Database>;
  /**
   * The request carried a verified Docs app session. Its client bypasses
   * row-level security, so profile reads scope themselves to the workspace.
   */
  appSession: boolean;
};

const json = (message: string, status: number) => ({
  error: NextResponse.json({ message }, { status }),
});

async function resolveDocsAppSession(request: Request) {
  if (!getAppSessionClaimsFromRequest(request, { targetApp: DOCS_APP_TARGET }))
    return null;
  const { resolveSessionAuthContext } = await import('@/lib/api-auth');
  return resolveSessionAuthContext(request, {
    allowAppSessionAuth: { targetApp: DOCS_APP_TARGET },
  });
}

export async function authorizeDocumentsRequest(
  request: Request,
  wsIdParam: string
): Promise<{ error: Response } | DocumentsRequestAuth> {
  const docsSession = await resolveDocsAppSession(request);
  if (docsSession && !docsSession.ok) return json('Unauthorized', 401);

  const supabase = docsSession?.supabase ?? (await createClient(request));
  const { user, authError } = docsSession
    ? { user: docsSession.user, authError: null }
    : await resolveAuthenticatedSessionUser(supabase);

  if (authError || !user) return json('Unauthorized', 401);
  if ((await checkUserSuspension(user.id)).suspended)
    return json('Account suspended', 403);

  // An unknown handle or a missing personal workspace reads as not found.
  let wsId: string;
  try {
    wsId = await normalizeWorkspaceId(wsIdParam, supabase);
  } catch (error) {
    if (error instanceof WorkspaceNotFoundError)
      return json('Workspace not found', 404);
    throw error;
  }
  if (!z.uuid().safeParse(wsId).success)
    return json('Workspace not found', 404);
  const membership = await verifyWorkspaceMembershipType({
    wsId: wsId,
    userId: user.id,
    supabase: supabase,
  });

  if (membership.error === 'membership_lookup_failed')
    return json('Failed to verify workspace access', 500);

  if (!membership.ok) return json('Forbidden', 403);

  const permissions = await getPermissions(
    docsSession ? { wsId, user } : { wsId, request }
  );
  if (!permissions || permissions.withoutPermission('manage_documents'))
    return json('Forbidden', 403);

  return { wsId, userId: user.id, supabase, appSession: !!docsSession };
}
