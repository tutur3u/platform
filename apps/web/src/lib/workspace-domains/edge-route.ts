import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { connection, NextResponse } from 'next/server';
import { resolveWorkspaceExternalProjectBinding } from '@/lib/external-projects/access';
import { buildWorkspaceExternalProjectDeliveryPayload } from '@/lib/external-projects/store';
import {
  EDGE_SECRET_HEADER,
  isValidEdgeSecret,
  type ResolvedWorkspaceDomain,
  resolveWorkspaceDomain,
} from './resolve';
import { buildWorkspaceDomainSite } from './site';

const HEADERS = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: HEADERS });

type FailureReason =
  | 'content_failed'
  | 'read_failed'
  | 'secret_differs'
  | 'secret_missing';

/** One line for every refused or failed answer, to find a broken site early. */
function logFailure(
  kind: 'resolve' | 'site',
  reason: FailureReason,
  wsId: string | null = null,
  error?: unknown
) {
  console.error('workspace-domains: site unavailable', {
    kind,
    reason,
    wsId,
    ...(error === undefined
      ? {}
      : { message: error instanceof Error ? error.message : 'unknown' }),
  });
}

function domainResolver(
  admin: TypedSupabaseClient,
  onWorkspace: (wsId: string) => void
) {
  return (host: string | null): Promise<ResolvedWorkspaceDomain | null> =>
    resolveWorkspaceDomain(
      admin,
      host,
      async (wsId) => {
        const binding = await resolveWorkspaceExternalProjectBinding(
          wsId,
          admin
        );
        return Boolean(binding.enabled && binding.canonical_project);
      },
      onWorkspace
    );
}

/**
 * Edge-only endpoints for the tuturuuu-workspace-domains Worker,
 * authenticated by WORKSPACE_DOMAINS_EDGE_SECRET. `resolve` returns public
 * workspace facts; `site` returns published content. Both answer only for
 * active, entitled domains and 404 otherwise. A failed read answers 503.
 */
export async function handleWorkspaceDomainEdgeRequest(
  request: Request,
  kind: 'resolve' | 'site'
) {
  await connection();
  const secret = process.env.WORKSPACE_DOMAINS_EDGE_SECRET;
  if (!secret) {
    logFailure(kind, 'secret_missing');
    return json({ error: 'unavailable' }, 503);
  }
  const provided = request.headers.get(EDGE_SECRET_HEADER);
  if (!isValidEdgeSecret(provided, secret)) {
    // Callers without the header are not the Worker and need no line.
    if (provided) logFailure(kind, 'secret_differs');
    return json({ error: 'unauthorized' }, 401);
  }

  let reason: FailureReason = 'read_failed';
  let workspaceId: string | null = null;
  try {
    const admin = (await createAdminClient()) as TypedSupabaseClient;
    const host = new URL(request.url).searchParams.get('host');
    const resolve = domainResolver(admin, (wsId) => {
      workspaceId = wsId;
    });
    const body =
      kind === 'resolve'
        ? await resolve(host)
        : await buildWorkspaceDomainSite(
            {
              resolve,
              assetOrigin: new URL(request.url).origin,
              publishedPayload: async (wsId) => {
                workspaceId = wsId;
                const binding = await resolveWorkspaceExternalProjectBinding(
                  wsId,
                  admin
                );
                if (!binding.enabled || !binding.canonical_project) return null;
                reason = 'content_failed';
                return buildWorkspaceExternalProjectDeliveryPayload(
                  { binding, includeDrafts: false, workspaceId: wsId },
                  admin
                );
              },
            },
            host
          );
    return body ? json(body) : json({ error: 'not_found' }, 404);
  } catch (error) {
    logFailure(kind, reason, workspaceId, error);
    return NextResponse.json(
      { error: 'unavailable' },
      { status: 503, headers: { ...HEADERS, 'Retry-After': '30' } }
    );
  }
}
