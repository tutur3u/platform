import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { collaborationPresenceId } from '@tuturuuu/realtime/core/opaque-ids';
import {
  signRealtimePayload,
  verifyRealtimePayload,
} from '@tuturuuu/realtime/core/token';
import {
  DOCS_TICKET_SECONDS,
  docsRoomKey,
  docsScopeSchema,
  docsTicketSchema,
  serviceRequestHeaders,
} from '@tuturuuu/realtime/documents/server';
import {
  AccountServiceError,
  accountPrivateRpc,
} from '@tuturuuu/utils/account-benefits-server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeDocumentsRequest } from '@/lib/documents/authorize';
import {
  docsRealtimeConfig,
  offerDocsRealtime,
} from '@/lib/documents/realtime-config';
import { seedDocsContent } from '@/lib/documents/realtime-content';

const ids = docsScopeSchema.pick({ workspace: true, document: true });
const headers = { 'Cache-Control': 'no-store' };
const claimSchema = z.object({
  epoch: z.uuid(),
  seed: z.string().optional(),
  expiresAt: z.string(),
});

export async function POST(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ wsId: string; documentId: string }>;
  }
) {
  const { wsId, documentId } = await params;
  const auth = await authorizeDocumentsRequest(request, wsId);
  if ('error' in auth) return auth.error;
  const parsed = ids.safeParse({ workspace: auth.wsId, document: documentId });
  if (!parsed.success || !(await offerDocsRealtime(auth.wsId, documentId)))
    return new Response(null, { status: 404, headers });

  const config = docsRealtimeConfig();
  if (!config) return new Response(null, { status: 503, headers });
  const renewal = request.headers.get('x-docs-renewal');
  try {
    let claimArgs: Record<string, unknown>;
    if (renewal !== null) {
      const previous = docsTicketSchema.safeParse(
        verifyRealtimePayload(renewal, config.ticketSecret)
      );
      if (
        !previous.success ||
        previous.data.workspace !== auth.wsId ||
        previous.data.document !== documentId ||
        previous.data.exp <= Date.now() / 1000 ||
        previous.data.actor !==
          collaborationPresenceId(
            config.ticketSecret,
            `docs/${docsRoomKey(previous.data)}`,
            auth.userId
          )
      )
        return new Response(null, { status: 401, headers });
      claimArgs = {
        p_expected: null,
        p_seed: null,
        p_renew_epoch: previous.data.epoch,
      };
    } else {
      const sb = await createAdminClient();
      const { data, error } = await sb
        .from('workspace_documents')
        .select('content')
        .eq('id', documentId)
        .eq('ws_id', auth.wsId)
        .maybeSingle();
      if (error || !data)
        return new Response(null, { status: error ? 503 : 404, headers });
      try {
        claimArgs = {
          p_expected: data.content,
          p_seed: Buffer.from(seedDocsContent(data.content)).toString('base64'),
        };
      } catch {
        return new Response(null, { status: 422, headers });
      }
    }
    const claim = claimSchema.parse(
      await accountPrivateRpc('docs_realtime_claim', {
        ...claimArgs,
        p_document: documentId,
        p_workspace: auth.wsId,
        p_expires: new Date(config.expiresAt).toISOString(),
      })
    );
    const scope = { ...parsed.data, epoch: claim.epoch };
    const key = docsRoomKey(scope);
    const leaseEnd = Math.min(config.expiresAt, Date.parse(claim.expiresAt));
    const exp = Math.min(
      Math.floor(leaseEnd / 1000),
      Math.floor(Date.now() / 1000) + DOCS_TICKET_SECONDS
    );
    if (exp <= Date.now() / 1000)
      return new Response(null, { status: 409, headers });
    if (renewal === null) {
      if (!claim.seed) return new Response(null, { status: 503, headers });
      const initialization = await fetch(
        new URL(`/initialize/${key}`, config.url),
        {
          method: 'POST',
          redirect: 'error',
          body: Buffer.from(claim.seed, 'base64'),
          headers: {
            ...serviceRequestHeaders(
              signRealtimePayload(
                {
                  ...scope,
                  aud: 'tuturuuu.docs.service',
                  operation: 'initialize',
                  exp,
                },
                config.serviceSecret
              ),
              'application/octet-stream'
            ),
            'x-docs-expiry': String(leaseEnd),
          },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!initialization.ok)
        return new Response(null, {
          status: initialization.status === 409 ? 409 : 503,
          headers,
        });
    }
    const endpoint = new URL(`/socket/${key}`, config.url);
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
    const actor = collaborationPresenceId(
      config.ticketSecret,
      `docs/${key}`,
      auth.userId
    );
    const token = signRealtimePayload(
      {
        ...scope,
        aud: 'tuturuuu.docs',
        actor,
        role: 'manage_documents',
        exp,
      },
      config.ticketSecret
    );
    return NextResponse.json(
      { endpoint: endpoint.href, token, epoch: scope.epoch, actor },
      { headers }
    );
  } catch (error) {
    return new Response(null, {
      status: error instanceof AccountServiceError ? error.status : 503,
      headers,
    });
  }
}
