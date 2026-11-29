import { createHash } from 'node:crypto';
import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  DOCS_SNAPSHOT_BYTES,
  docsServiceSchema,
  readDocsBytes,
} from '@tuturuuu/realtime/documents/server';
import {
  AccountServiceError,
  accountPrivateRpc,
} from '@tuturuuu/utils/account-benefits-server';
import { projectDocsContent } from '@/lib/documents/realtime-content';

const headers = { 'Cache-Control': 'no-store' };

export async function POST(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ operation: string }>;
  }
) {
  const { operation } = await params;
  const secret = process.env.DOCS_REALTIME_SERVICE_SECRET?.trim();
  const token = request.headers
    .get('Authorization')
    ?.match(/^Bearer (\S+)$/)?.[1];
  if (!secret || !token) return new Response(null, { status: 401, headers });
  const ticket = docsServiceSchema.safeParse(
    verifyRealtimePayload(token, secret)
  );
  if (
    !ticket.success ||
    ticket.data.operation !== operation ||
    ticket.data.exp <= Date.now() / 1000 ||
    ticket.data.exp > Date.now() / 1000 + 60
  )
    return new Response(null, { status: 401, headers });
  const { workspace, document, epoch } = ticket.data;
  const args = { p_workspace: workspace, p_document: document, p_epoch: epoch };
  try {
    if (operation === 'stop' && !ticket.data.recovery) {
      await accountPrivateRpc('docs_realtime_stop', args);
    } else if (
      operation === 'publish' ||
      (operation === 'stop' && ticket.data.recovery)
    ) {
      const cursor = Number(request.headers.get('x-docs-cursor') ?? NaN);
      if (operation === 'stop' && cursor === -1) {
        // Node adapters can attach an empty stream to a bodiless POST, so the
        // unseeded marker means "no bytes", not "no body".
        const bodiless =
          !request.body || (await readDocsBytes(request, 0))?.length === 0;
        if (!bodiless) return new Response(null, { status: 400, headers });
        await accountPrivateRpc('docs_realtime_stop', {
          ...args,
          p_cursor: -1,
        });
        return new Response(null, { status: 204, headers });
      }
      if (
        !Number.isSafeInteger(cursor) ||
        cursor < (operation === 'publish' ? 1 : 0) ||
        cursor > 12_000
      )
        return new Response(null, { status: 400, headers });
      const bytes = await readDocsBytes(request, DOCS_SNAPSHOT_BYTES);
      if (!bytes?.length) return new Response(null, { status: 413, headers });
      let content: unknown;
      try {
        content = projectDocsContent(bytes);
      } catch {
        return new Response(null, { status: 422, headers });
      }
      await accountPrivateRpc(
        operation === 'stop' ? 'docs_realtime_stop' : 'docs_realtime_publish',
        {
          ...args,
          p_cursor: cursor,
          p_hash: createHash('sha256').update(bytes).digest('hex'),
          p_content: content,
        }
      );
    } else return new Response(null, { status: 404, headers });
    return new Response(null, { status: 204, headers });
  } catch (error) {
    return new Response(null, {
      status: error instanceof AccountServiceError ? error.status : 503,
      headers,
    });
  }
}
