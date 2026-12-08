import { describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceDocument,
  createWorkspaceDocumentWriter,
  deleteWorkspaceDocument,
  getWorkspaceDocument,
  listAllWorkspaceDocuments,
  listWorkspaceDocuments,
  type updateWorkspaceDocument,
  updateWorkspaceDocumentInTab,
  WorkspaceDocumentConflictError,
} from './documents';
import { InternalApiError } from './internal-api-error';

function createJsonResponse(payload: unknown) {
  return {
    json: async () => payload,
    ok: true,
    status: 200,
  };
}

describe('documents internal API helpers', () => {
  const options = (fetchMock: ReturnType<typeof vi.fn>) => ({
    baseUrl: 'https://internal.example.com',
    fetch: fetchMock as unknown as typeof fetch,
  });

  it('lists workspace documents through the centralized workspace API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        data: [{ id: 'doc-1', name: 'Roadmap' }],
        pagination: { filteredTotal: 1, limit: 25, offset: 50 },
      })
    );

    await listWorkspaceDocuments(
      'workspace 1',
      { limit: 25, offset: 50, search: 'roadmap' },
      options(fetchMock)
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/workspaces/workspace%201/documents?limit=25&offset=50&search=roadmap',
      expect.objectContaining({ cache: 'no-store' })
    );
  });

  it('loads every document page for legacy unpaginated list parity', async () => {
    const firstPageDocuments = Array.from({ length: 100 }, (_, index) => ({
      id: `doc-${index}`,
      name: `Document ${index}`,
    }));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        createJsonResponse({
          data: firstPageDocuments,
          pagination: { filteredTotal: 101, limit: 100, offset: 0 },
        })
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          data: [{ id: 'doc-100', name: 'Document 100' }],
          pagination: { filteredTotal: 101, limit: 100, offset: 100 },
        })
      );

    const result = await listAllWorkspaceDocuments(
      'ws-1',
      {},
      options(fetchMock)
    );

    expect(result.data).toHaveLength(101);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://internal.example.com/api/v1/workspaces/ws-1/documents?limit=100&offset=0',
      expect.objectContaining({ cache: 'no-store' })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://internal.example.com/api/v1/workspaces/ws-1/documents?limit=100&offset=100',
      expect.objectContaining({ cache: 'no-store' })
    );
  });

  it('creates workspace documents with the expected JSON payload', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        createJsonResponse({ id: 'doc-1', message: 'success' })
      );

    await createWorkspaceDocument(
      'workspace 1',
      { name: 'Launch plan' },
      options(fetchMock)
    );

    const [, init] = fetchMock.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/workspaces/workspace%201/documents',
      expect.objectContaining({
        body: JSON.stringify({ name: 'Launch plan' }),
        cache: 'no-store',
        method: 'POST',
      })
    );
    expect(headers.get('content-type')).toBe('application/json');
  });

  it('loads a workspace document detail with encoded route params', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        data: { id: 'document / 1', name: 'Launch plan' },
      })
    );

    await getWorkspaceDocument(
      'workspace 1',
      'document / 1',
      options(fetchMock)
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/workspaces/workspace%201/documents/document%20%2F%201',
      expect.objectContaining({ cache: 'no-store' })
    );
  });

  it('deletes workspace documents with encoded route params', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(createJsonResponse({ message: 'deleted' }));

    await deleteWorkspaceDocument(
      'workspace 1',
      'document / 1',
      options(fetchMock)
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/workspaces/workspace%201/documents/document%20%2F%201',
      expect.objectContaining({
        cache: 'no-store',
        method: 'DELETE',
      })
    );
  });
});

describe('workspace document writer', () => {
  const V1 = '2026-12-08T04:00:00.000001+00:00';
  const V2 = '2026-12-08T04:00:01.000002+00:00';
  const V3 = '2026-12-08T04:00:02.000003+00:00';

  it('sends writes one at a time, each with the version the last one returned', async () => {
    const calls: unknown[] = [];
    let release: () => void = () => {};
    const update = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockImplementationOnce(async (_ws, _doc, payload) => {
        calls.push(payload);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { message: 'ok', updated_at: V2 };
      })
      .mockImplementationOnce(async (_ws, _doc, payload) => {
        calls.push(payload);
        return { message: 'ok', updated_at: V3 };
      });
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'doc',
      baseUpdatedAt: V1,
      update,
    });

    const first = writer.save({ content: 'a' });
    const second = writer.save({ name: 'Plan' });
    await Promise.resolve();
    // The second write waits for the first so it never races its own base.
    expect(calls).toEqual([{ content: 'a', base_updated_at: V1 }]);
    release();
    await Promise.all([first, second]);
    expect(calls).toEqual([
      { content: 'a', base_updated_at: V1 },
      { name: 'Plan', base_updated_at: V2 },
    ]);
  });

  it('stops every later write once Web reports a version conflict', async () => {
    const update = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockRejectedValueOnce(
        new InternalApiError('stale', 409, 'DOCUMENT_VERSION_CONFLICT')
      );
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'doc',
      baseUpdatedAt: V1,
      update,
    });

    await expect(writer.save({ content: 'stale' })).rejects.toBeInstanceOf(
      WorkspaceDocumentConflictError
    );
    expect(writer.conflicted).toBe(true);
    await expect(writer.save({ content: 'more' })).rejects.toBeInstanceOf(
      WorkspaceDocumentConflictError
    );
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('keeps the base after other failures so a retry stays conditional', async () => {
    const update = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockRejectedValueOnce(new InternalApiError('busy', 503))
      .mockRejectedValueOnce(
        new InternalApiError('room', 409, 'DOCS_ROOM_ACTIVE')
      )
      .mockResolvedValueOnce({ message: 'ok', updated_at: V2 });
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'doc',
      baseUpdatedAt: V1,
      update,
    });

    await expect(writer.save({ content: 'a' })).rejects.toThrow('busy');
    await expect(writer.save({ content: 'a' })).rejects.toThrow('room');
    await writer.save({ content: 'a' });
    expect(writer.conflicted).toBe(false);
    for (const [, , payload] of update.mock.calls)
      expect(payload).toEqual({ content: 'a', base_updated_at: V1 });
  });

  it('sends no version for an editor whose body a live room owns', async () => {
    const update = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockResolvedValue({ message: 'ok', updated_at: V2 });
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'doc',
      baseUpdatedAt: V1,
      conditional: false,
      update,
    });

    await writer.save({ name: 'One' });
    await writer.save({ is_public: false });
    expect(update.mock.calls.map(([, , payload]) => payload)).toEqual([
      { name: 'One' },
      { is_public: false },
    ]);
  });
});

describe('updates from outside the open editor', () => {
  const V1 = '2026-12-08T05:00:00.000001+00:00';
  const V2 = '2026-12-08T05:00:01.000002+00:00';
  const V3 = '2026-12-08T05:00:02.000003+00:00';

  it('lets a same-tab sidebar move advance the editor version without a conflict', async () => {
    const editorUpdate = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockResolvedValueOnce({ message: 'ok', updated_at: V2 })
      .mockResolvedValueOnce({ message: 'ok', updated_at: V3 });
    const directUpdate = vi.fn<typeof updateWorkspaceDocument>();
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'open-doc',
      baseUpdatedAt: V1,
      update: editorUpdate,
    });
    const release = writer.register();
    try {
      await updateWorkspaceDocumentInTab(
        'ws',
        'open-doc',
        { parent_id: null, position: 2 },
        directUpdate
      );
      await writer.save({ content: 'after the move' });
    } finally {
      release();
    }

    expect(directUpdate).not.toHaveBeenCalled();
    expect(editorUpdate.mock.calls.map(([, , payload]) => payload)).toEqual([
      { parent_id: null, position: 2, base_updated_at: V1 },
      { content: 'after the move', base_updated_at: V2 },
    ]);
    expect(writer.conflicted).toBe(false);
  });

  it('updates documents that are not open in this tab unconditionally', async () => {
    const directUpdate = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockResolvedValue({ message: 'ok', updated_at: V2 });
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'closed-doc',
      baseUpdatedAt: V1,
      update: vi.fn<typeof updateWorkspaceDocument>(),
    });
    writer.register()();

    await updateWorkspaceDocumentInTab(
      'ws',
      'closed-doc',
      { position: 4 },
      directUpdate
    );
    await updateWorkspaceDocumentInTab(
      'ws',
      'sibling-doc',
      { position: 5 },
      directUpdate
    );
    expect(directUpdate.mock.calls).toEqual([
      ['ws', 'closed-doc', { position: 4 }],
      ['ws', 'sibling-doc', { position: 5 }],
    ]);
  });

  it('stops the editor when a same-tab move meets another copy’s save', async () => {
    const editorUpdate = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockRejectedValueOnce(
        new InternalApiError('stale', 409, 'DOCUMENT_VERSION_CONFLICT')
      );
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'moved-elsewhere',
      baseUpdatedAt: V1,
      update: editorUpdate,
    });
    const release = writer.register();
    try {
      await expect(
        updateWorkspaceDocumentInTab('ws', 'moved-elsewhere', { position: 1 })
      ).rejects.toBeInstanceOf(WorkspaceDocumentConflictError);
    } finally {
      release();
    }
    expect(writer.conflicted).toBe(true);
  });

  it('tells subscribers the moment a same-tab move latches a conflict', async () => {
    const editorUpdate = vi
      .fn<typeof updateWorkspaceDocument>()
      .mockRejectedValueOnce(
        new InternalApiError('stale', 409, 'DOCUMENT_VERSION_CONFLICT')
      );
    const writer = createWorkspaceDocumentWriter({
      workspaceId: 'ws',
      documentId: 'watched-doc',
      baseUpdatedAt: V1,
      update: editorUpdate,
    });
    const listener = vi.fn();
    const stop = writer.subscribe(listener);
    const release = writer.register();
    try {
      expect(listener).not.toHaveBeenCalled();
      await expect(
        updateWorkspaceDocumentInTab('ws', 'watched-doc', { position: 3 })
      ).rejects.toBeInstanceOf(WorkspaceDocumentConflictError);
      expect(listener).toHaveBeenCalledTimes(1);

      // A subscriber that arrives after the conflict hears about it at once.
      const late = vi.fn();
      writer.subscribe(late);
      expect(late).toHaveBeenCalledTimes(1);
    } finally {
      release();
      stop();
    }
  });
});
