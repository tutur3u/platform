import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { connection, NextResponse } from 'next/server';
import { authorizeDocumentsRequest } from '@/lib/documents/authorize';

const headers = { 'Cache-Control': 'private, no-store' };

/**
 * The workspace a Docs surface renders: its resolved ID and whether the
 * document hierarchy is on. The same membership and `manage_documents` gate
 * as the documents API applies, so a denied caller learns nothing more.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ wsId: string }> }
) {
  await connection();
  const { wsId } = await params;
  const auth = await authorizeDocumentsRequest(request, wsId);
  if ('error' in auth) return auth.error;
  return NextResponse.json(
    {
      ws_id: auth.wsId,
      hierarchy: await getFeatureFlag(auth.wsId, 'ENABLE_DOCUMENT_HIERARCHY'),
    },
    { headers }
  );
}
