import { requireMindAccess } from '@tuturuuu/mind-core/access';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

export const DEFAULT_MIND_JSON_LIMIT = 1024 * 1024;
export const MAX_MIND_GRAPH_JSON_LIMIT = 2 * 1024 * 1024;

const mindGuidSchema = z.guid();

export function isMindGuid(value: string): boolean {
  return mindGuidSchema.safeParse(value).success;
}

export type MindRouteAuthContext = {
  normalizedWsId: string;
  supabase: TypedSupabaseClient;
  user: SupabaseUser;
};

export function withMindWorkspaceAuth<TParams extends { wsId: string }>(
  handler: (
    request: NextRequest,
    context: MindRouteAuthContext,
    params: TParams
  ) => Promise<NextResponse> | NextResponse,
  options?: { maxPayloadSize?: number; rateLimitKind?: 'read' | 'mutate' }
) {
  return withSessionAuth<TParams>(
    async (request, authContext, params) => {
      const access = await requireMindAccess({
        context: authContext,
        request,
        wsId: params.wsId,
      });
      if (!access.ok) return access.response;

      return handler(
        request,
        {
          normalizedWsId: access.normalizedWsId,
          supabase: authContext.supabase,
          user: authContext.user,
        },
        params
      );
    },
    {
      allowAppSessionAuth: true,
      maxPayloadSize: options?.maxPayloadSize ?? DEFAULT_MIND_JSON_LIMIT,
      rateLimitKind: options?.rateLimitKind,
    }
  );
}

// Recovery opts in because a different tab can change the session cookie.
// The header can only restrict the authenticated read, never select its actor.
export function mindRecoveryScope(
  request: NextRequest,
  access: MindRouteAuthContext
) {
  const expected = request.headers.get('X-Mind-Recovery-Actor');
  if (expected === null) return {};
  if (expected !== access.user.id) return null;
  return {
    recoveryScope: {
      actorId: access.user.id,
      workspaceId: access.normalizedWsId,
    },
  };
}

export function privateMindJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function readBoundedJsonBody(
  request: Request,
  maxBytes = DEFAULT_MIND_JSON_LIMIT
): Promise<
  { ok: true; value: unknown } | { ok: false; status: 400 | 413; error: string }
> {
  const contentLength = request.headers.get('content-length');
  if (contentLength) {
    const parsedLength = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: 'Request body exceeds limit',
      };
    }
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          status: 413,
          error: 'Request body exceeds limit',
        };
      }
      body += decoder.decode(value, { stream: true });
    }
    return { ok: true, value: JSON.parse(body + decoder.decode()) };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  } finally {
    reader.releaseLock();
  }
}
