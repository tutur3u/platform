import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { connection, NextResponse } from 'next/server';
import { authorizeDocumentsRequest } from '@/lib/documents/authorize';
import { loadDocumentOwners } from '@/lib/documents/owners';
import {
  documentCreateSchema,
  hasHierarchyFields,
} from '@/lib/documents/payload';
import {
  attachDocumentOwner,
  type WorkspaceDocumentRow,
} from '@/lib/documents/present';
import {
  insertDocumentWithSchemaFallback,
  restoreDocumentMetadata,
  selectDocumentsWithSchemaFallback,
} from '@/lib/documents/schema-fallback';
import {
  attachDocumentSource,
  loadMeetingDocumentIds,
} from '@/lib/documents/source';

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
  const { wsId, userId } = auth;

  await connection();
  const hierarchyEnabled = await getFeatureFlag(
    wsId,
    'ENABLE_DOCUMENT_HIERARCHY'
  );
  const url = new URL(req.url);
  const search = url.searchParams.get('search')?.trim() ?? '';
  const parsedLimit = Number.parseInt(
    url.searchParams.get('limit') ?? '50',
    10
  );
  const parsedOffset = Number.parseInt(
    url.searchParams.get('offset') ?? '0',
    10
  );
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 100)
    : 50;
  const offset = Number.isFinite(parsedOffset) ? Math.max(parsedOffset, 0) : 0;

  const {
    result: { data, error, count },
    legacy,
  } = await selectDocumentsWithSchemaFallback(
    hierarchyEnabled,
    (columns, legacy) => {
      let query = sbAdmin
        .from('workspace_documents')
        .select(columns, { count: 'exact' })
        .eq('ws_id', wsId)
        .order(legacy ? 'created_at' : 'updated_at', { ascending: false })
        .order('id', { ascending: false });

      if (search) {
        // Match the typed text literally rather than as LIKE wildcards.
        query = query.ilike('name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
      }
      return query.range(offset, offset + limit - 1);
    }
  );

  if (error) {
    console.error('Error listing documents:', error.message);
    return NextResponse.json(
      { message: 'Error listing documents' },
      { status: 500 }
    );
  }

  // documentColumns() is not a select literal, so the client types the rows as a parser error.
  const rows = ((data ?? []) as unknown as WorkspaceDocumentRow[]).map((row) =>
    restoreDocumentMetadata(row, legacy)
  );
  const ownerIds: string[] = [];
  const seenOwners = new Set<string>();
  for (const row of rows) {
    const ownerId = row.owner_id;
    if (typeof ownerId !== 'string' || seenOwners.has(ownerId)) continue;
    seenOwners.add(ownerId);
    ownerIds.push(ownerId);
  }
  const [owners, meetingIds] = await Promise.all([
    loadDocumentOwners(auth, ownerIds),
    loadMeetingDocumentIds(
      sbAdmin,
      rows.map((row) => row.id)
    ),
  ]);
  if (owners == null || meetingIds == null) {
    return NextResponse.json(
      { message: 'Error listing documents' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    data: rows.map((row) =>
      attachDocumentSource(attachDocumentOwner(row, owners, userId), meetingIds)
    ),
    pagination: {
      limit,
      offset,
      filteredTotal: count ?? 0,
    },
  });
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
