import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({ docsEnabled: true }));
const q = vi.hoisted(() => ({
  readWorkspace: vi.fn(),
  isWorkspaceMember: vi.fn(),
  hasWorkspacePermission: vi.fn(),
  readOfficeRoles: vi.fn(),
}));
const iq = vi.hoisted(() => ({
  readDocumentDetail: vi.fn(),
  readOfficeItemDetail: vi.fn(),
  updateOfficeItemVisibility: vi.fn(),
  listOfficeItemMembers: vi.fn(),
  listWorkspaceMembersForSharing: vi.fn(),
  upsertOfficeItemMember: vi.fn(),
  deleteOfficeItemMember: vi.fn(),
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
vi.mock('./queries', () => q);
vi.mock('./item-queries', () => iq);

const {
  readWorkspaceItemSharing,
  updateWorkspaceItemSharing,
  workspaceItemShareMutationSchema,
} = await import('./share');

const wsId = '22222222-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const instanceId = '55555555-6666-4777-8888-999999999999';
const creatorId = '11111111-1111-4111-8111-111111111111';
const teammateId = '33333333-3333-4333-8333-333333333333';

const creatorIsAdmin = async (userId: string) =>
  new Map(userId === creatorId ? [[itemId, 'admin']] : []);

beforeEach(() => {
  fx.docsEnabled = true;
  q.readWorkspace.mockReset().mockResolvedValue({ personal: false, creatorId });
  q.isWorkspaceMember.mockReset().mockResolvedValue(true);
  q.hasWorkspacePermission.mockReset().mockResolvedValue(true);
  // Creating an item writes the creator's admin role; nobody else has one.
  q.readOfficeRoles.mockReset().mockImplementation(creatorIsAdmin);
  iq.readDocumentDetail.mockReset().mockResolvedValue({
    id: itemId,
    name: 'Spec',
    content: '',
    is_public: false,
    updated_at: null,
    created_at: null,
  });
  iq.readOfficeItemDetail.mockReset().mockResolvedValue({
    id: itemId,
    ws_id: wsId,
    kind: 'slides',
    title: 'Deck',
    content: null,
    content_schema: 'slides',
    content_schema_version: 1,
    revision: 1,
    visibility: 'restricted',
    created_by: creatorId,
    updated_at: '2026-12-16T05:00:00Z',
  });
  iq.listOfficeItemMembers.mockReset().mockResolvedValue([]);
  iq.listWorkspaceMembersForSharing
    .mockReset()
    .mockResolvedValue([{ userId: teammateId, displayName: 'Linh' }]);
  iq.updateOfficeItemVisibility.mockReset().mockResolvedValue(undefined);
  iq.upsertOfficeItemMember.mockReset().mockResolvedValue(undefined);
  iq.deleteOfficeItemMember.mockReset().mockResolvedValue(undefined);
});

describe('workspace item explicit sharing', () => {
  it('refuses public visibility in schema and refuses Docs mutations', async () => {
    expect(
      workspaceItemShareMutationSchema.safeParse({
        action: 'visibility',
        instanceId,
        visibility: 'public',
      }).success
    ).toBe(false);

    await expect(
      updateWorkspaceItemSharing({
        actorId: creatorId,
        meetingWsId: wsId,
        metadata: { app: 'docs', itemKind: 'doc', wsId, itemId },
        mutation: {
          action: 'visibility',
          instanceId,
          visibility: 'workspace',
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });
  });

  it('allows only an item manager (never an editor/viewer or non-invited manager on restricted) to grant workspace members', async () => {
    // Non-creator document manager on a restricted item cannot manage sharing.
    await expect(
      updateWorkspaceItemSharing({
        actorId: teammateId,
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        mutation: {
          action: 'visibility',
          instanceId,
          visibility: 'workspace',
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    // An editor also cannot manage sharing.
    q.readOfficeRoles.mockResolvedValue(new Map([[itemId, 'editor']]));
    await expect(
      readWorkspaceItemSharing({
        actorId: teammateId,
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    // Creator (item admin) grants an active workspace member editor access.
    q.readOfficeRoles.mockImplementation(creatorIsAdmin);
    await updateWorkspaceItemSharing({
      actorId: creatorId,
      meetingWsId: wsId,
      metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
      mutation: {
        action: 'grant',
        instanceId,
        userId: teammateId,
        role: 'editor',
      },
    });
    expect(iq.upsertOfficeItemMember).toHaveBeenCalledWith(
      itemId,
      teammateId,
      'editor'
    );
  });

  it('refuses granting non-members of the workspace and refuses any sharing in personal workspaces', async () => {
    q.isWorkspaceMember.mockImplementation(
      async (_ws: string, userId: string) => userId === creatorId
    );
    await expect(
      updateWorkspaceItemSharing({
        actorId: creatorId,
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        mutation: {
          action: 'grant',
          instanceId,
          userId: teammateId,
          role: 'viewer',
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    q.readWorkspace.mockResolvedValue({ personal: true, creatorId });
    q.isWorkspaceMember.mockResolvedValue(true);
    await expect(
      updateWorkspaceItemSharing({
        actorId: creatorId,
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        mutation: {
          action: 'visibility',
          instanceId,
          visibility: 'workspace',
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });
    expect(iq.upsertOfficeItemMember).not.toHaveBeenCalled();
    expect(iq.updateOfficeItemVisibility).not.toHaveBeenCalled();
  });

  it('refuses downgrading or revoking an existing item admin from a call', async () => {
    const coAdminId = '66666666-6666-4666-8666-666666666666';
    q.readOfficeRoles.mockImplementation(async (userId: string) =>
      userId === coAdminId
        ? new Map([[itemId, 'admin']])
        : creatorIsAdmin(userId)
    );

    await expect(
      updateWorkspaceItemSharing({
        actorId: creatorId,
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        mutation: {
          action: 'grant',
          instanceId,
          userId: coAdminId,
          role: 'viewer',
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    await expect(
      updateWorkspaceItemSharing({
        actorId: creatorId,
        meetingWsId: wsId,
        metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        mutation: {
          action: 'revoke',
          instanceId,
          userId: coAdminId,
        },
      })
    ).rejects.toMatchObject({ status: 403, code: 'workspace_item_forbidden' });

    expect(iq.upsertOfficeItemMember).not.toHaveBeenCalled();
    expect(iq.deleteOfficeItemMember).not.toHaveBeenCalled();
  });
});
