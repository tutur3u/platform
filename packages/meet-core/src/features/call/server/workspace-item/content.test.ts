import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({ docsEnabled: true }));
const q = vi.hoisted(() => ({
  readWorkspace: vi.fn(),
  isWorkspaceMember: vi.fn(),
  hasWorkspacePermission: vi.fn(),
  officeKindEnabled: vi.fn(),
  readOfficeRoles: vi.fn(),
}));
const iq = vi.hoisted(() => ({
  readDocumentDetail: vi.fn(),
  updateDocumentContent: vi.fn(),
  readOfficeItemDetail: vi.fn(),
  saveOfficeItemContent: vi.fn(),
  updateOfficeItemTitle: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../workspace-items/constants', () => ({
  get WORKSPACE_ITEM_DOCS_ENABLED() {
    return fx.docsEnabled;
  },
}));
vi.mock('../../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  DOCS_URL: 'https://tuturuuu.com/docs',
  SHEETS_URL: 'https://tuturuuu.com/sheets',
  SLIDES_URL: 'https://tuturuuu.com/slides',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
}));
vi.mock('./queries', () => q);
vi.mock('./item-queries', () => iq);

const { readWorkspaceItemContent, saveWorkspaceItemContent } =
  await import('./content');

const wsId = '22222222-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const instanceId = '55555555-6666-4777-8888-999999999999';

beforeEach(() => {
  fx.docsEnabled = true;
  q.readWorkspace
    .mockReset()
    .mockResolvedValue({ personal: false, creatorId: 'owner-1' });
  q.isWorkspaceMember.mockReset().mockResolvedValue(true);
  q.hasWorkspacePermission.mockReset().mockResolvedValue(true);
  q.officeKindEnabled.mockReset().mockResolvedValue(true);
  q.readOfficeRoles.mockReset().mockResolvedValue(new Map());
  iq.readDocumentDetail.mockReset().mockResolvedValue({
    id: itemId,
    name: 'Meeting Spec',
    content: '{"type":"doc"}',
    is_public: false,
    updated_at: '2026-12-16T05:00:00Z',
    created_at: '2026-12-16T04:00:00Z',
  });
  iq.updateDocumentContent.mockReset().mockResolvedValue({
    status: 'saved',
    updatedAt: '2026-12-16T05:01:00Z',
  });
  iq.readOfficeItemDetail.mockReset().mockResolvedValue({
    id: itemId,
    ws_id: wsId,
    kind: 'slides',
    title: 'Launch Deck',
    content: { markdown: '# Slide 1' },
    content_schema: 'slides',
    content_schema_version: 1,
    revision: 3,
    visibility: 'workspace',
    created_by: 'creator-1',
    updated_at: '2026-12-16T05:00:00Z',
  });
  iq.saveOfficeItemContent
    .mockReset()
    .mockResolvedValue({ status: 'saved', revision: 4 });
  iq.updateOfficeItemTitle.mockReset().mockResolvedValue(undefined);
});

describe('workspace item embedded content access & saves', () => {
  it('never widens restricted Slides/Sheets to a document manager who is not creator or invited member', async () => {
    iq.readOfficeItemDetail.mockResolvedValue({
      id: itemId,
      ws_id: wsId,
      kind: 'slides',
      title: 'Private Deck',
      content: { markdown: '# Secret' },
      content_schema: 'slides',
      content_schema_version: 1,
      revision: 1,
      visibility: 'restricted',
      created_by: 'creator-1',
      updated_at: '2026-12-16T05:00:00Z',
    });

    await expect(
      readWorkspaceItemContent({
        viewerId: 'other-manager',
        meetingWsId: wsId,
        instanceId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    // An explicitly invited viewer can read in read-only mode, but cannot save.
    q.readOfficeRoles.mockResolvedValue(new Map([[itemId, 'viewer']]));
    const loaded = await readWorkspaceItemContent({
      viewerId: 'invited-viewer',
      meetingWsId: wsId,
      instanceId,
      metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
    });
    expect(loaded.access).toEqual({
      canRead: true,
      canEdit: false,
      canManage: false,
    });
    await expect(
      saveWorkspaceItemContent({
        actorId: 'invited-viewer',
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        save: {
          app: 'slides',
          instanceId,
          content: { markdown: '# Hacked' },
          contentSchemaVersion: 1,
          baseRevision: 1,
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });
  });

  it('reports 409-class conflict results for stale Slides/Sheets revisions and stale Docs writes', async () => {
    iq.saveOfficeItemContent.mockResolvedValue({
      status: 'conflict',
      currentRevision: 7,
    });
    const slideSave = await saveWorkspaceItemContent({
      actorId: 'creator-1',
      meetingWsId: wsId,
      metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
      save: {
        app: 'slides',
        instanceId,
        content: { markdown: '# Updated' },
        contentSchemaVersion: 1,
        baseRevision: 3,
      },
    });
    expect(slideSave).toEqual({
      status: 'conflict',
      code: 'OFFICE_REVISION_CONFLICT',
      currentRevision: 7,
    });

    iq.updateDocumentContent.mockResolvedValue({
      status: 'conflict',
      updatedAt: '2026-12-16T05:05:00Z',
    });
    const docSave = await saveWorkspaceItemContent({
      actorId: 'member-1',
      meetingWsId: wsId,
      metadata: { app: 'docs', itemKind: 'doc', wsId, itemId },
      save: {
        app: 'docs',
        instanceId,
        content: '{"type":"doc"}',
        baseUpdatedAt: '2026-12-16T05:00:00Z',
      },
    });
    expect(docSave).toEqual({
      status: 'conflict',
      code: 'DOCUMENT_VERSION_CONFLICT',
      updatedAt: '2026-12-16T05:05:00Z',
    });
  });

  it('refuses Docs reads/writes without manage_documents and blocks foreign workspaces or Tasks', async () => {
    q.hasWorkspacePermission.mockResolvedValue(false);
    await expect(
      readWorkspaceItemContent({
        viewerId: 'member-no-docs',
        meetingWsId: wsId,
        instanceId,
        metadata: { app: 'docs', itemKind: 'doc', wsId, itemId },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    q.hasWorkspacePermission.mockResolvedValue(true);
    await expect(
      readWorkspaceItemContent({
        viewerId: 'member-1',
        meetingWsId: '99999999-3333-4444-8555-666666666666',
        instanceId,
        metadata: { app: 'docs', itemKind: 'doc', wsId, itemId },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    await expect(
      readWorkspaceItemContent({
        viewerId: 'member-1',
        meetingWsId: wsId,
        instanceId,
        metadata: { app: 'tasks', itemKind: 'task', wsId, itemId },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });
  });
});
