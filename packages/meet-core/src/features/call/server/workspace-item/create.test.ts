import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  docsEnabled: true,
  store: vi.fn(),
  activate: vi.fn(),
}));
const q = vi.hoisted(() => ({
  readWorkspace: vi.fn(),
  isWorkspaceMember: vi.fn(),
  hasWorkspacePermission: vi.fn(),
  officeKindEnabled: vi.fn(),
  standaloneOfficeKindEnabled: vi.fn(),
}));
const iq = vi.hoisted(() => ({
  createDocument: vi.fn(),
  createOfficeItem: vi.fn(),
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

const { MeetCallAccessError } = await import('../../lib/call-access');
const { createWorkspaceItem, workspaceItemCreateSchema } =
  await import('./create');

const wsId = '22222222-3333-4444-8555-666666666666';
const createdId = '44444444-5555-4666-8777-888888888888';

const storedInstance = (metadata: Record<string, unknown>) => ({
  instance: {
    id: 'inst-1',
    seriesKey: 'meeting:m1',
    meetingId: 'm1',
    activityKind: 'workspace-item' as const,
    title: 'Shared item',
    externalResourceId: createdId,
    metadata,
    isActive: true,
    createdAt: '2026-12-16T00:00:00Z',
    updatedAt: '2026-12-16T00:00:00Z',
    lastUsedAt: '2026-12-16T00:00:00Z',
  },
  createdBy: 'host-1',
});

beforeEach(() => {
  fx.docsEnabled = true;
  q.readWorkspace
    .mockReset()
    .mockResolvedValue({ personal: false, creatorId: 'owner-1' });
  q.isWorkspaceMember.mockReset().mockResolvedValue(true);
  q.hasWorkspacePermission.mockReset().mockResolvedValue(true);
  q.officeKindEnabled.mockReset().mockResolvedValue(true);
  q.standaloneOfficeKindEnabled.mockReset().mockResolvedValue(true);
  iq.createDocument
    .mockReset()
    .mockResolvedValue({ id: createdId, title: 'Design Spec' });
  iq.createOfficeItem
    .mockReset()
    .mockResolvedValue({ id: createdId, title: 'Q4 Deck' });
  fx.store
    .mockReset()
    .mockImplementation(async (item: { metadata: Record<string, unknown> }) =>
      storedInstance(item.metadata)
    );
  fx.activate
    .mockReset()
    .mockImplementation(
      async () => fx.store.mock.results[0]?.value ?? storedInstance({})
    );
});

describe('createWorkspaceItem', () => {
  it('validates input and rejects visibility overrides for Docs or public visibility', () => {
    expect(
      workspaceItemCreateSchema.safeParse({
        app: 'docs',
        title: 'Spec',
        visibility: 'restricted',
      }).success
    ).toBe(false);
    expect(
      workspaceItemCreateSchema.safeParse({
        app: 'slides',
        title: 'Deck',
        visibility: 'public',
      }).success
    ).toBe(false);
    expect(
      workspaceItemCreateSchema.safeParse({
        app: 'slides',
        title: 'Deck',
        visibility: 'restricted',
      }).success
    ).toBe(true);
  });

  it('creates a Doc, links and activates it, and returns the dedicated-app link when mounted or Web fallback before mount', async () => {
    const previousMounts = process.env.NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS;
    process.env.NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS =
      'docs-app,sheets,slides';
    try {
      const { instance } = await createWorkspaceItem({
        actorId: 'host-1',
        meetingWsId: wsId,
        canManage: true,
        input: { app: 'docs', title: 'Design Spec' },
        store: fx.store,
        activate: fx.activate,
      });
      expect(iq.createDocument).toHaveBeenCalledWith(
        wsId,
        'host-1',
        'Design Spec'
      );
      expect(fx.activate).toHaveBeenCalledWith('inst-1');
      expect(instance.card).toEqual({
        access: 'full',
        app: 'docs',
        itemKind: 'doc',
        title: 'Design Spec',
        href: `https://tuturuuu.com/docs/${wsId}/${createdId}`,
      });
    } finally {
      if (previousMounts === undefined) {
        delete process.env.NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS;
      } else {
        process.env.NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS = previousMounts;
      }
    }
  });

  it('creates a Slide deck with explicit visibility and forces restricted in personal workspaces', async () => {
    await createWorkspaceItem({
      actorId: 'host-1',
      meetingWsId: wsId,
      canManage: true,
      input: { app: 'slides', title: 'Q4 Deck', visibility: 'restricted' },
      store: fx.store,
      activate: fx.activate,
    });
    expect(iq.createOfficeItem).toHaveBeenCalledWith(
      wsId,
      'slides',
      'host-1',
      'Q4 Deck',
      'restricted'
    );

    q.readWorkspace.mockResolvedValue({ personal: true, creatorId: 'host-1' });
    await createWorkspaceItem({
      actorId: 'host-1',
      meetingWsId: wsId,
      canManage: true,
      input: { app: 'sheets', title: 'Budget', visibility: 'workspace' },
      store: fx.store,
      activate: fx.activate,
    });
    expect(iq.createOfficeItem).toHaveBeenLastCalledWith(
      wsId,
      'sheet',
      'host-1',
      'Budget',
      'restricted'
    );
  });

  it('refuses non-managers, missing manage_documents, non-members, and other users personal workspaces', async () => {
    for (const setup of [
      () => ({ canManage: false }),
      () => {
        q.isWorkspaceMember.mockResolvedValue(false);
        return {};
      },
      () => {
        q.hasWorkspacePermission.mockResolvedValue(false);
        return {};
      },
      () => {
        q.readWorkspace.mockResolvedValue({
          personal: true,
          creatorId: 'someone-else',
        });
        return {};
      },
    ]) {
      q.readWorkspace.mockResolvedValue({
        personal: false,
        creatorId: 'owner-1',
      });
      q.isWorkspaceMember.mockResolvedValue(true);
      q.hasWorkspacePermission.mockResolvedValue(true);
      const override = setup();
      await expect(
        createWorkspaceItem({
          actorId: 'host-1',
          meetingWsId: wsId,
          canManage: true,
          input: { app: 'slides', title: 'Deck' },
          store: fx.store,
          activate: fx.activate,
          ...override,
        })
      ).rejects.toMatchObject({
        status: 403,
        code: 'workspace_item_forbidden',
      });
    }
    expect(iq.createOfficeItem).not.toHaveBeenCalled();
  });

  it('answers 503 unavailable when the office kind flag is off or Docs is held', async () => {
    q.officeKindEnabled.mockResolvedValue(false);
    await expect(
      createWorkspaceItem({
        actorId: 'host-1',
        meetingWsId: wsId,
        canManage: true,
        input: { app: 'sheets', title: 'Sheet' },
        store: fx.store,
        activate: fx.activate,
      })
    ).rejects.toMatchObject({
      status: 503,
      code: 'workspace_item_unavailable',
    });

    fx.docsEnabled = false;
    const error = await createWorkspaceItem({
      actorId: 'host-1',
      meetingWsId: wsId,
      canManage: true,
      input: { app: 'docs', title: 'Doc' },
      store: fx.store,
      activate: fx.activate,
    }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(MeetCallAccessError);
    expect(error).toMatchObject({
      status: 503,
      code: 'workspace_item_unavailable',
    });
  });

  it('keeps newly created slides/sheets in-meeting only (empty href) when standalone flag is off', async () => {
    q.officeKindEnabled.mockResolvedValue(true);
    q.standaloneOfficeKindEnabled.mockResolvedValue(false);
    const { instance } = await createWorkspaceItem({
      actorId: 'host-1',
      meetingWsId: wsId,
      canManage: true,
      input: { app: 'slides', title: 'Q4 Deck' },
      store: fx.store,
      activate: fx.activate,
    });
    expect(instance.card).toEqual({
      access: 'full',
      app: 'slides',
      itemKind: 'deck',
      title: 'Q4 Deck',
      href: '',
    });
  });
});
