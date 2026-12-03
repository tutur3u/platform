import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { authorizeDocumentsRequest } from '@/lib/documents/authorize';
import { loadDocumentOwners } from '@/lib/documents/owners';
import {
  documentPatchSchema,
  hasHierarchyFields,
} from '@/lib/documents/payload';
import {
  attachDocumentOwner,
  type WorkspaceDocumentRow,
} from '@/lib/documents/present';
import { offerDocsRealtime } from '@/lib/documents/realtime-config';
import {
  restoreDocumentMetadata,
  selectDocumentsWithSchemaFallback,
} from '@/lib/documents/schema-fallback';
import {
  attachDocumentSource,
  loadMeetingDocumentIds,
} from '@/lib/documents/source';

const notFound = () =>
  NextResponse.json({ error: 'Document not found' }, { status: 404 });
const isDocumentId = (id: string) => z.uuid().safeParse(id).success;

interface Params {
  params: Promise<{
    wsId: string;
    documentId: string;
  }>;
}

export async function PATCH(req: Request, { params }: Params) {
  const sbAdmin = await createAdminClient();
  const { wsId: wsIdParam, documentId } = await params;
  const auth = await authorizeDocumentsRequest(req, wsIdParam);
  if ('error' in auth) return auth.error;
  if (!isDocumentId(documentId)) return notFound();

  const parsed = documentPatchSchema.safeParse(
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
    !(await getFeatureFlag(auth.wsId, 'ENABLE_DOCUMENT_HIERARCHY'))
  ) {
    return NextResponse.json(
      { message: 'Document hierarchy is disabled' },
      { status: 403 }
    );
  }

  const { data: document, error } = await sbAdmin
    .from('workspace_documents')
    .update(data)
    .eq('id', documentId)
    .eq('ws_id', auth.wsId)
    .select('id')
    .maybeSingle();

  if (error?.code === 'TD001') {
    return NextResponse.json(
      {
        code: 'DOCS_ROOM_ACTIVE',
        message: 'Reopen the document to use its live editor',
      },
      { status: 409 }
    );
  }

  if (error) {
    console.error('Error updating document:', error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (!document) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  return NextResponse.json(
    { message: 'Document updated successfully' },
    { status: 200 }
  );
}

export async function GET(request: Request, { params }: Params) {
  await connection();
  const sbAdmin = await createAdminClient();
  const { wsId: wsIdParam, documentId } = await params;
  const auth = await authorizeDocumentsRequest(request, wsIdParam);
  if ('error' in auth) return auth.error;
  if (!isDocumentId(documentId)) return notFound();

  const hierarchyEnabled = await getFeatureFlag(
    auth.wsId,
    'ENABLE_DOCUMENT_HIERARCHY'
  );
  const {
    result: { data, error },
    legacy,
  } = await selectDocumentsWithSchemaFallback(hierarchyEnabled, (columns) =>
    sbAdmin
      .from('workspace_documents')
      .select(columns)
      .eq('id', documentId)
      .eq('ws_id', auth.wsId)
      .maybeSingle()
  );

  if (error) {
    console.error('Error loading document:', error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // documentColumns() is not a select literal, so the client types the row as a parser error.
  const row = data as unknown as WorkspaceDocumentRow | null;
  if (!row) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  const document = restoreDocumentMetadata(row, legacy);
  const [owners, meetingIds] = await Promise.all([
    loadDocumentOwners(auth, document.owner_id ? [document.owner_id] : []),
    loadMeetingDocumentIds(sbAdmin, [document.id]),
  ]);
  if (owners == null || meetingIds == null) {
    return NextResponse.json(
      { error: 'Error loading document' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    data: attachDocumentSource(
      attachDocumentOwner(document, owners, auth.userId),
      meetingIds
    ),
    // Whether the editor opens this document in the live co-editing room.
    realtime: await offerDocsRealtime(auth.wsId, documentId),
  });
}

export async function DELETE(request: Request, { params }: Params) {
  const sbAdmin = await createAdminClient();
  const { wsId: wsIdParam, documentId } = await params;
  const auth = await authorizeDocumentsRequest(request, wsIdParam);
  if ('error' in auth) return auth.error;
  if (!isDocumentId(documentId)) return notFound();

  const { data, error } = await sbAdmin
    .from('workspace_documents')
    .delete()
    .eq('id', documentId)
    .eq('ws_id', auth.wsId)
    .select('id')
    .maybeSingle();

  if (error?.code === 'TD001') {
    return NextResponse.json(
      {
        code: 'DOCS_ROOM_ACTIVE',
        message: 'Stop and recover the live room before deleting the document',
      },
      { status: 409 }
    );
  }

  if (error) {
    console.error('Error deleting document:', error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (!data) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  return NextResponse.json(
    { message: 'Document deleted successfully' },
    { status: 200 }
  );
}
