import { beforeEach, describe, expect, it, vi } from 'vitest';

const q = vi.hoisted(() => ({
  readWorkspace: vi.fn(),
  isWorkspaceMember: vi.fn(),
  hasWorkspacePermission: vi.fn(),
  canReadTasks: vi.fn(),
}));
const list = vi.hoisted(() => ({
  listDocuments: vi.fn(),
  listOfficeItems: vi.fn(),
  listOfficeRoles: vi.fn(),
  listTasks: vi.fn(),
  listCalendarEvents: vi.fn(),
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
vi.mock('./queries', () => q);
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('./picker-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./picker-queries')>()),
  ...list,
}));
vi.mock('./access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./access')>()),
  resolveWorkspaceItems: vi.fn(),
}));
const docs = vi.hoisted(() => ({ enabled: true }));
vi.mock('../../workspace-items/constants', () => ({
  get WORKSPACE_ITEM_DOCS_ENABLED() {
    return docs.enabled;
  },
}));
vi.mock('../../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
}));

const { MeetCallAccessError } = await import('../../lib/call-access');
const { containsPattern } = await import('./picker-queries');
const {
  listWorkspaceItemsForPicker,
  workspaceItemPickerQuerySchema,
  WORKSPACE_ITEM_PAGE_SIZE,
} = await import('./picker');

const wsId = '22222222-3333-4444-8555-666666666666';
const run = (
  query: Record<string, unknown>,
  over: Record<string, unknown> = {}
) =>
  listWorkspaceItemsForPicker({
    actorId: 'host-1',
    wsId,
    canManage: true,
    query: workspaceItemPickerQuerySchema.parse(query),
    now: new Date('2026-12-08T05:00:00Z'),
    ...over,
  });

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(MeetCallAccessError);
  const { status, message, code } = error as InstanceType<
    typeof MeetCallAccessError
  >;
  return { status, message, code };
}

const refusal = {
  status: 403,
  message: 'Workspace item unavailable',
  code: 'workspace_item_forbidden',
};

beforeEach(() => {
  docs.enabled = true;
  q.readWorkspace
    .mockReset()
    .mockResolvedValue({ personal: false, creatorId: 'owner-1' });
  q.isWorkspaceMember.mockReset().mockResolvedValue(true);
  q.hasWorkspacePermission.mockReset().mockResolvedValue(true);
  q.canReadTasks.mockReset().mockResolvedValue(true);
  list.listDocuments
    .mockReset()
    .mockResolvedValue([{ itemId: 'd1', title: ' Plan ' }]);
  list.listOfficeItems.mockReset().mockResolvedValue([]);
  list.listOfficeRoles.mockReset().mockResolvedValue(new Map());
  list.listTasks
    .mockReset()
    .mockResolvedValue([{ itemId: 't1', title: 'Ship' }]);
  list.listCalendarEvents
    .mockReset()
    .mockResolvedValue({ rows: [], more: false });
});

describe('workspace item picker', () => {
  it('lists the meeting workspace items with the escaped search', async () => {
    expect(await run({ app: 'docs', q: '50%_off\\' })).toEqual({
      wsId,
      rows: [{ itemId: 'd1', title: 'Plan' }],
    });
    expect(list.listDocuments).toHaveBeenCalledWith({
      wsId,
      pattern: '%50\\%\\_off\\\\%',
      offset: 0,
      limit: WORKSPACE_ITEM_PAGE_SIZE,
    });
    expect(containsPattern('a')).toBe('%a%');
  });

  it('pages with a numeric cursor', async () => {
    list.listTasks.mockResolvedValue(
      Array.from({ length: WORKSPACE_ITEM_PAGE_SIZE + 1 }, (_, i) => ({
        itemId: `t${i}`,
        title: `Task ${i}`,
      }))
    );
    const page = await run({ app: 'tasks', cursor: '50' });
    expect(page.rows).toHaveLength(WORKSPACE_ITEM_PAGE_SIZE);
    expect(page.nextCursor).toBe('100');
    expect(list.listTasks.mock.calls[0]?.[0]).toMatchObject({ offset: 50 });
  });

  it('refuses every case with one identical response', async () => {
    const cases: [
      string,
      () => void,
      Record<string, unknown>,
      Record<string, unknown>?,
    ][] = [
      ['not a manager', () => {}, { app: 'docs' }, { canManage: false }],
      [
        'someone else’s personal workspace',
        () =>
          q.readWorkspace.mockResolvedValue({ personal: true, creatorId: 'x' }),
        { app: 'docs' },
      ],
      [
        'missing workspace',
        () => q.readWorkspace.mockResolvedValue(null),
        { app: 'docs' },
      ],
      [
        'docs without manage_documents',
        () => q.hasWorkspacePermission.mockResolvedValue(false),
        { app: 'docs' },
      ],
      [
        'calendar without membership',
        () => q.isWorkspaceMember.mockResolvedValue(false),
        { app: 'calendar' },
      ],
      [
        'calendar without manage_calendar',
        () => q.hasWorkspacePermission.mockResolvedValue(false),
        { app: 'calendar' },
      ],
      [
        'tasks without read access',
        () => q.canReadTasks.mockResolvedValue(false),
        { app: 'tasks' },
      ],
    ];
    for (const [label, arrange, query, over] of cases) {
      arrange();
      expect({ label, ...(await errorOf(run(query, over))) }).toEqual({
        label,
        ...refusal,
      });
      q.readWorkspace.mockResolvedValue({
        personal: false,
        creatorId: 'owner-1',
      });
      q.isWorkspaceMember.mockResolvedValue(true);
      q.hasWorkspacePermission.mockResolvedValue(true);
      q.canReadTasks.mockResolvedValue(true);
    }
    expect(list.listDocuments).not.toHaveBeenCalled();
    expect(list.listTasks).not.toHaveBeenCalled();
    expect(list.listCalendarEvents).not.toHaveBeenCalled();
  });

  it('checks membership then manage_calendar and owns the calendar window', async () => {
    await run({ app: 'calendar', kind: 'event' });
    expect(q.hasWorkspacePermission).toHaveBeenCalledWith(
      wsId,
      'host-1',
      'manage_calendar'
    );
    expect(q.isWorkspaceMember.mock.invocationCallOrder[0]).toBeLessThan(
      q.hasWorkspacePermission.mock.invocationCallOrder[0] as number
    );
    expect(list.listCalendarEvents.mock.calls[0]?.[0]).toMatchObject({
      from: '2026-12-07T05:00:00.000Z',
      to: '2027-01-07T05:00:00.000Z',
    });
    expect(await run({ app: 'calendar', kind: 'agenda' })).toEqual({
      wsId,
      rows: [{ itemId: wsId, title: '' }],
    });
  });

  it('offers the next page of events when copies left this one short', async () => {
    list.listCalendarEvents.mockResolvedValue({
      rows: [{ itemId: 'e1', title: 'Launch' }],
      more: true,
    });
    expect(await run({ app: 'calendar', kind: 'event' })).toEqual({
      wsId,
      rows: [{ itemId: 'e1', title: 'Launch' }],
      nextCursor: String(WORKSPACE_ITEM_PAGE_SIZE),
    });
  });

  it('answers Docs as unavailable while it is held, and lists it once enabled', async () => {
    docs.enabled = false;
    expect(await errorOf(run({ app: 'docs' }))).toEqual({
      status: 503,
      message: 'Workspace items are not available yet',
      code: 'workspace_item_unavailable',
    });
    expect(list.listDocuments).not.toHaveBeenCalled();
    expect(q.hasWorkspacePermission).not.toHaveBeenCalled();
    // The hold is Docs only.
    expect((await run({ app: 'tasks' })).rows).toEqual([
      { itemId: 't1', title: 'Ship' },
    ]);
    // The hold answers first, for every caller.
    q.readWorkspace.mockClear();
    expect(
      await errorOf(run({ app: 'docs' }, { canManage: false }))
    ).toMatchObject({ status: 503, code: 'workspace_item_unavailable' });
    expect(q.readWorkspace).not.toHaveBeenCalled();
    docs.enabled = true;
    expect((await run({ app: 'docs' })).rows).toEqual([
      { itemId: 'd1', title: 'Plan' },
    ]);
  });

  it('a failed read is unavailable (503)', async () => {
    list.listDocuments.mockRejectedValue(new Error('db down'));
    expect(await errorOf(run({ app: 'docs' }))).toMatchObject({
      status: 503,
      code: 'workspace_item_unavailable',
    });
  });

  it('office rows follow resolveOfficeAccess per item', async () => {
    q.hasWorkspacePermission.mockResolvedValue(false);
    list.listOfficeItems.mockResolvedValue([
      { id: 's1', title: 'Team sheet', visibility: 'workspace' },
      { id: 's2', title: 'Private sheet', visibility: 'restricted' },
      { id: 's3', title: 'Invited sheet', visibility: 'restricted' },
    ]);
    list.listOfficeRoles.mockResolvedValue(new Map([['s3', 'viewer']]));
    expect((await run({ app: 'sheets' })).rows).toEqual([
      { itemId: 's1', title: 'Team sheet' },
      { itemId: 's3', title: 'Invited sheet' },
    ]);
    expect(list.listOfficeItems.mock.calls[0]?.[0]).toMatchObject({
      kind: 'sheet',
    });
  });

  it("a manager does not list other people's restricted items, but keeps items it holds a role on and workspace items", async () => {
    q.hasWorkspacePermission.mockResolvedValue(true);
    list.listOfficeItems.mockResolvedValue([
      { id: 's1', title: 'Team', visibility: 'workspace', created_by: 'u1' },
      {
        id: 's2',
        title: 'Only u1',
        visibility: 'restricted',
        created_by: 'u1',
      },
      {
        id: 's3',
        title: 'Mine',
        visibility: 'restricted',
        created_by: 'host-1',
      },
      {
        id: 's7',
        title: 'Mine, role removed',
        visibility: 'restricted',
        created_by: 'host-1',
      },
      {
        id: 's4',
        title: 'Granted',
        visibility: 'restricted',
        created_by: 'u1',
      },
      {
        id: 's5',
        title: 'Open',
        visibility: 'authenticated',
        created_by: 'u1',
      },
      { id: 's6', title: 'Linked', visibility: 'public', created_by: 'u1' },
    ]);
    list.listOfficeRoles.mockResolvedValue(
      new Map([
        ['s3', 'admin'],
        ['s4', 'viewer'],
      ])
    );
    expect((await run({ app: 'sheets' })).rows.map((r) => r.itemId)).toEqual([
      's1',
      's3',
      's4',
      's5',
      's6',
    ]);
  });

  it.each([
    [{ app: 'drive' }],
    [{ app: 'docs', kind: 'sheet' }],
    [{ app: 'tasks', kind: 'board' }],
    [{ app: 'docs', cursor: '-1' }],
    [{ app: 'docs', cursor: '5000' }],
    [{ app: 'docs', wsId }],
    [{ app: 'docs', q: 'x'.repeat(101) }],
  ])('rejects the query %j', (query) => {
    expect(workspaceItemPickerQuerySchema.safeParse(query).success).toBe(false);
  });
});
