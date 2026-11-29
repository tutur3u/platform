import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types/db';
import { NextResponse } from 'next/server';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
  WorkspaceNotFoundError,
} from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';
import { RequestActorError, resolveRequestActor } from '../app-session-actor';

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

export async function authorizeDocumentsRequest(
  request: Request,
  wsIdParam: string
): Promise<{ error: Response } | DocumentsRequestAuth> {
  let actor: Awaited<ReturnType<typeof resolveRequestActor>>;
  try {
    actor = await resolveRequestActor(request, {
      appTargets: [DOCS_APP_TARGET],
      routeParams: { wsId: wsIdParam },
      rateLimitKeyPrefix: 'docs',
      failClosedSupabaseSuspension: true,
    });
  } catch (error) {
    if (error instanceof RequestActorError) {
      const messages = {
        401: 'Unauthorized',
        403: 'Account suspended',
        429: 'Too many Docs requests',
      };
      return json(messages[error.status], error.status);
    }
    console.error(
      'Docs authentication failed',
      error instanceof Error ? error.name : undefined
    );
    return json('Failed to authenticate request', 500);
  }
  const { user, supabase, principal } = actor;
  if (!user) return json('Unauthorized', 401);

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
    principal
      ? { wsId, user: principal.user }
      : { wsId, request: actor.request }
  );
  if (!permissions || permissions.withoutPermission('manage_documents'))
    return json('Forbidden', 403);

  return { wsId, userId: user.id, supabase, appSession: !!principal };
}
