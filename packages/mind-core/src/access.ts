import 'server-only';

import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { normalizeWorkspaceId } from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { verifyMindWorkspaceAccess } from './access-core';

/**
 * Minimal authenticated-session shape mind-core needs. Structurally compatible
 * with the app-side `SessionAuthContext` from `@/lib/api-auth`, so route
 * handlers can pass their resolved auth context directly.
 */
export interface MindAuthContext {
  supabase: TypedSupabaseClient;
  user: SupabaseUser;
}

export async function requireMindAccess({
  context,
  request,
  wsId,
}: {
  context: MindAuthContext;
  request: Request;
  wsId: string;
}): Promise<
  | {
      ok: true;
      normalizedWsId: string;
    }
  | {
      ok: false;
      response: NextResponse;
    }
> {
  const nextRequest =
    'nextUrl' in request ? (request as NextRequest) : undefined;
  const access = await verifyMindWorkspaceAccess({
    normalizeWorkspaceId: (id, supabase) =>
      normalizeWorkspaceId(id, supabase, nextRequest),
    supabase: context.supabase,
    userId: context.user.id,
    wsId,
  });

  if (!access.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: access.error },
        { status: access.status }
      ),
    };
  }

  return { normalizedWsId: access.normalizedWsId, ok: true };
}
