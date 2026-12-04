import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { connection, NextResponse } from 'next/server';
import { authorizeDocumentsRequest } from '@/lib/documents/authorize';
import {
  listWorkspaceDocumentsForViewer,
  parseDocumentListQuery,
} from '@/lib/documents/list';
import {
  documentCreateSchema,
  hasHierarchyFields,
} from '@/lib/documents/payload';
import { insertDocumentWithSchemaFallback } from '@/lib/documents/schema-fallback';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  const sbAdmin = await createAdminClient();
  const { wsId: id } = await params;
  const auth = await authorizeDocumentsRequest(req, id);
  if ('error' in auth) return auth.error;

  await connection();
  const hierarchyEnabled = await getFeatureFlag(
    auth.wsId,
    'ENABLE_DOCUMENT_HIERARCHY'
  );
  const page = await listWorkspaceDocumentsForViewer(
    sbAdmin,
    auth,
    hierarchyEnabled,
    parseDocumentListQuery(new URL(req.url).searchParams)
  );
  if (!page) {
    return NextResponse.json(
      { message: 'Error listing documents' },
      { status: 500 }
    );
  }
  return NextResponse.json(page);
}

export async function POST(req: Request, { params }: Params) {
  const sbAdmin = await createAdminClient();
  const { wsId: id } = await params;
  const auth = await authorizeDocumentsRequest(req, id);
  if ('error' in auth) return auth.error;
  const { wsId, userId } = auth;

  const parsed = documentCreateSchema.safeParse(
    await req.json().catch(() => undefined)
  );
  if (!parsed.success)
    return NextResponse.json(
      { message: 'Invalid document payload' },
      { status: 400 }
    );
  const data = parsed.data;
  if (
    hasHierarchyFields(data) &&
    !(await getFeatureFlag(wsId, 'ENABLE_DOCUMENT_HIERARCHY'))
  ) {
    return NextResponse.json(
      { message: 'Document hierarchy is disabled' },
      { status: 403 }
    );
  }

  const { data: doc, error } = await insertDocumentWithSchemaFallback(
    sbAdmin,
    { ...data, ws_id: wsId },
    userId
  );

  if (error) {
    console.error('Error creating document:', error.message);
    return NextResponse.json(
      { message: 'Error creating document' },
      { status: 500 }
    );
  }

  return NextResponse.json({ id: doc.id, message: 'success' });
}
