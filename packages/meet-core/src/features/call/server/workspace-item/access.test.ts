import { beforeEach, describe, expect, it, vi } from 'vitest';

const q = vi.hoisted(() => ({
  readWorkspace: vi.fn(),
  isWorkspaceMember: vi.fn(),
  hasWorkspacePermission: vi.fn(),
  canReadTasks: vi.fn(),
  readDocuments: vi.fn(),
  readOfficeItems: vi.fn(),
  readOfficeRoles: vi.fn(),
  readTasks: vi.fn(),
  readCalendarEvents: vi.fn(),
  calls: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('./queries', () => q);

const { resolveWorkspaceItems, WORKSPACE_ITEM_RESOLVE_CAP } =
  await import('./access');

const wsId = '22222222-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const userId = 'viewer-1';

const ref = (app: string, itemKind: string, id = itemId) =>
  ({ app, itemKind, wsId, itemId: id }) as never;

beforeEach(() => {
  q.calls.length = 0;
  q.readWorkspace
    .mockReset()
    .mockResolvedValue({ personal: false, creatorId: 'owner-1' });
  q.isWorkspaceMember.mockReset().mockImplementation(async () => {
    q.calls.push('membership');
    return true;
  });
  q.hasWorkspacePermission
    .mockReset()
    .mockImplementation(async (_ws: string, _u: string, perm: string) => {
      q.calls.push(perm);
      return true;
    });
  q.canReadTasks.mockReset().mockResolvedValue(true);
  q.readDocuments
    .mockReset()
    .mockResolvedValue([{ id: itemId, title: 'Plan' }]);
  q.readOfficeItems
    .mockReset()
    .mockResolvedValue([
      { id: itemId, title: 'Budget', visibility: 'workspace' },
    ]);
  q.readOfficeRoles.mockReset().mockResolvedValue(new Map());
  q.readTasks.mockReset().mockResolvedValue([{ id: itemId, title: 'Ship it' }]);
  q.readCalendarEvents
    .mockReset()
    .mockResolvedValue([{ id: itemId, title: 'Standup' }]);
});

describe('resolveWorkspaceItems', () => {
  it('resolves an openable item of every app', async () => {
    const refs = [
      ref('docs', 'doc'),
      ref('sheets', 'sheet'),
      ref('slides', 'deck'),
      ref('tasks', 'task'),
      ref('calendar', 'event'),
      ref('calendar', 'agenda', wsId),
    ];
    expect(await resolveWorkspaceItems(userId, refs)).toEqual([
      { title: 'Plan', personal: false },
      { title: 'Budget', personal: false },
      { title: 'Budget', personal: false },
      { title: 'Ship it', personal: false },
      { title: 'Standup', personal: false },
      { title: '', personal: false },
    ]);
  });

  it('docs need membership and manage_documents', async () => {
    q.hasWorkspacePermission.mockResolvedValue(false);
    expect(await resolveWorkspaceItems(userId, [ref('docs', 'doc')])).toEqual([
      null,
    ]);
    expect(q.hasWorkspacePermission).toHaveBeenCalledWith(
      wsId,
      userId,
      'manage_documents'
    );
    expect(q.readDocuments).not.toHaveBeenCalled();
    q.hasWorkspacePermission.mockResolvedValue(true);
    q.isWorkspaceMember.mockResolvedValue(false);
    expect(await resolveWorkspaceItems(userId, [ref('docs', 'doc')])).toEqual([
      null,
    ]);
  });

  it('calendar checks membership, then manage_calendar (parity)', async () => {
    await resolveWorkspaceItems(userId, [ref('calendar', 'event')]);
    expect(q.calls).toEqual(['membership', 'manage_calendar']);
  });

  it('a sharer without manage_calendar gets the same answer as a missing event', async () => {
    q.hasWorkspacePermission.mockResolvedValue(false);
    const forbidden = await resolveWorkspaceItems(userId, [
      ref('calendar', 'event'),
    ]);
    q.hasWorkspacePermission.mockResolvedValue(true);
    q.readCalendarEvents.mockResolvedValue([]);
    const missing = await resolveWorkspaceItems(userId, [
      ref('calendar', 'event'),
    ]);
    expect(forbidden).toEqual([null]);
    expect(missing).toEqual(forbidden);
  });

  it('an encrypted event title is never shown', async () => {
    q.readCalendarEvents.mockResolvedValue([{ id: itemId, title: null }]);
    expect(
      await resolveWorkspaceItems(userId, [ref('calendar', 'event')])
    ).toEqual([{ title: null, personal: false }]);
  });

  it('office items follow resolveOfficeAccess and the kind flag', async () => {
    q.readOfficeItems.mockResolvedValue([
      { id: itemId, title: 'Secret', visibility: 'restricted' },
    ]);
    q.hasWorkspacePermission.mockResolvedValue(false);
    expect(
      await resolveWorkspaceItems(userId, [ref('sheets', 'sheet')])
    ).toEqual([null]);
    q.readOfficeRoles.mockResolvedValue(new Map([[itemId, 'viewer']]));
    expect(
      await resolveWorkspaceItems(userId, [ref('sheets', 'sheet')])
    ).toEqual([{ title: 'Secret', personal: false }]);
  });

  it("a document manager does not open another person's restricted item", async () => {
    q.readOfficeItems.mockResolvedValue([
      {
        id: itemId,
        title: 'Only me',
        visibility: 'restricted',
        created_by: 'someone-else',
      },
    ]);
    q.hasWorkspacePermission.mockResolvedValue(true);
    expect(
      await resolveWorkspaceItems(userId, [ref('sheets', 'sheet')])
    ).toEqual([null]);
    expect(
      await resolveWorkspaceItems(userId, [ref('slides', 'deck')])
    ).toEqual([null]);
  });

  it('a restricted item opens for its creator and a grantee through their item role only', async () => {
    q.hasWorkspacePermission.mockResolvedValue(false);
    q.readOfficeItems.mockResolvedValue([
      {
        id: itemId,
        title: 'Mine',
        visibility: 'restricted',
        created_by: userId,
      },
    ]);
    q.readOfficeRoles.mockResolvedValue(new Map([[itemId, 'admin']]));
    expect(
      await resolveWorkspaceItems(userId, [ref('sheets', 'sheet')])
    ).toEqual([{ title: 'Mine', personal: false }]);
    q.readOfficeItems.mockResolvedValue([
      {
        id: itemId,
        title: 'Granted',
        visibility: 'restricted',
        created_by: 'someone-else',
      },
    ]);
    q.readOfficeRoles.mockResolvedValue(new Map([[itemId, 'viewer']]));
    expect(
      await resolveWorkspaceItems(userId, [ref('sheets', 'sheet')])
    ).toEqual([{ title: 'Granted', personal: false }]);
  });

  it.each([
    ['a member', true, false],
    ['a member with manage_documents', true, true],
    ['a former workspace member', false, false],
  ])(
    'a creator whose item role was removed cannot open a restricted item: %s',
    async (_label, member, manageDocuments) => {
      q.isWorkspaceMember.mockResolvedValue(member);
      q.hasWorkspacePermission.mockResolvedValue(manageDocuments);
      q.readOfficeItems.mockResolvedValue([
        {
          id: itemId,
          title: 'Mine',
          visibility: 'restricted',
          created_by: userId,
        },
      ]);
      expect(
        await resolveWorkspaceItems(userId, [
          ref('sheets', 'sheet'),
          ref('slides', 'deck'),
        ])
      ).toEqual([null, null]);
    }
  );

  it('a document manager still reads workspace, authenticated and public items', async () => {
    q.hasWorkspacePermission.mockResolvedValue(true);
    for (const visibility of ['workspace', 'authenticated', 'public']) {
      q.readOfficeItems.mockResolvedValue([
        { id: itemId, title: visibility, visibility, created_by: 'other' },
      ]);
      expect(
        await resolveWorkspaceItems(userId, [ref('slides', 'deck')])
      ).toEqual([{ title: visibility, personal: false }]);
    }
  });

  it('tasks need canReadWorkspaceTasks and a task in the workspace', async () => {
    q.canReadTasks.mockResolvedValue(false);
    expect(await resolveWorkspaceItems(userId, [ref('tasks', 'task')])).toEqual(
      [null]
    );
    expect(q.readTasks).not.toHaveBeenCalled();
    q.canReadTasks.mockResolvedValue(true);
    q.readTasks.mockResolvedValue([]);
    expect(await resolveWorkspaceItems(userId, [ref('tasks', 'task')])).toEqual(
      [null]
    );
  });

  it('a personal workspace admits only its creator', async () => {
    q.readWorkspace.mockResolvedValue({ personal: true, creatorId: 'owner-1' });
    expect(await resolveWorkspaceItems(userId, [ref('docs', 'doc')])).toEqual([
      null,
    ]);
    expect(q.isWorkspaceMember).not.toHaveBeenCalled();
    expect(
      await resolveWorkspaceItems('owner-1', [ref('docs', 'doc')])
    ).toEqual([{ title: 'Plan', personal: true }]);
  });

  it('a missing workspace resolves nothing', async () => {
    q.readWorkspace.mockResolvedValue(null);
    expect(await resolveWorkspaceItems(userId, [ref('docs', 'doc')])).toEqual([
      null,
    ]);
  });

  it('batches one check and one read per app, and caps the work', async () => {
    expect(WORKSPACE_ITEM_RESOLVE_CAP).toBe(10);
    const refs = Array.from(
      { length: WORKSPACE_ITEM_RESOLVE_CAP + 5 },
      (_, i) =>
        ref(
          'docs',
          'doc',
          `44444444-5555-4666-8777-${String(i).padStart(12, '0')}`
        )
    );
    q.readDocuments.mockImplementation(async (_ws: string, ids: string[]) =>
      ids.map((id) => ({ id, title: id }))
    );
    const results = await resolveWorkspaceItems(userId, refs);
    expect(q.readDocuments).toHaveBeenCalledTimes(1);
    expect(q.readDocuments.mock.calls[0]?.[1]).toHaveLength(
      WORKSPACE_ITEM_RESOLVE_CAP
    );
    expect(q.isWorkspaceMember).toHaveBeenCalledTimes(1);
    expect(results.filter(Boolean)).toHaveLength(WORKSPACE_ITEM_RESOLVE_CAP);
    expect(results.slice(WORKSPACE_ITEM_RESOLVE_CAP)).toEqual(
      Array(5).fill(null)
    );
  });

  it('a failed lookup throws instead of granting', async () => {
    q.isWorkspaceMember.mockRejectedValue(new Error('down'));
    await expect(
      resolveWorkspaceItems(userId, [ref('docs', 'doc')])
    ).rejects.toThrow('down');
  });

  it.each([
    ['slides', 'deck'],
    ['sheets', 'sheet'],
  ] as const)(
    'resolves %s with its standalone link in a workspace with no Office flags',
    async (app, kind) => {
      expect(await resolveWorkspaceItems(userId, [ref(app, kind)])).toEqual([
        { title: 'Budget', personal: false },
      ]);
    }
  );
});
