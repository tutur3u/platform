import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Denial matrix for shared workspace items, through the real room route
 * (`roomRoute`), the real instance and picker handlers and the real per-app
 * access rules; only the reads below them are faked. Every refusal of a share
 * or a picker list must be the same response, byte for byte.
 */

const fx = vi.hoisted(() => ({
  stored: [] as Record<string, unknown>[],
  access: vi.fn(),
  room: vi.fn(),
  rpc: vi.fn(),
  perm: vi.fn(),
  docsEnabled: false,
}));
const q = vi.hoisted(() => ({
  readWorkspace: vi.fn(),
  isWorkspaceMember: vi.fn(),
  hasWorkspacePermission: vi.fn(),
  canReadTasks: vi.fn(),
  officeKindEnabled: vi.fn(),
  standaloneOfficeKindEnabled: vi.fn(),
  readDocuments: vi.fn(),
  readOfficeItems: vi.fn(),
  readOfficeRoles: vi.fn(),
  readTasks: vi.fn(),
  readCalendarEvents: vi.fn(),
}));
const list = vi.hoisted(() => ({
  containsPattern: (term: string) => `%${term}%`,
  listDocuments: vi.fn(),
  listOfficeItems: vi.fn(),
  listOfficeRoles: vi.fn(),
  listTasks: vi.fn(),
  listCalendarEvents: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('../../lib/call-access', () => {
  class MeetCallAccessError extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string
    ) {
      super(message);
    }
  }
  return {
    MeetCallAccessError,
    getMeetCallAccess: (...args: unknown[]) => fx.access(...args),
  };
});
vi.mock('../../lib/guest-access', () => ({
  getMeetGuestCallAccess: async () => null,
}));
vi.mock('../room-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../room-service')>()),
  callRoomService: fx.room,
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {
    constructor(public status: number) {
      super('rpc-error');
    }
  },
  accountPrivateRpc: fx.rpc,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: fx.perm,
    schema: () => ({
      from: () => {
        const filters: Record<string, unknown> = {};
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return query;
          },
          maybeSingle: async () => ({
            data:
              fx.stored.find((row) =>
                Object.entries(filters).every(
                  ([key, value]) => row[key] === value
                )
              ) ?? null,
            error: null,
          }),
        };
        return query;
      },
    }),
  }),
}));
vi.mock('./queries', () => q);
vi.mock('./picker-queries', () => list);
vi.mock('../../workspace-items/constants', () => ({
  get WORKSPACE_ITEM_DOCS_ENABLED() {
    return fx.docsEnabled;
  },
}));
vi.mock('../../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
}));

const { MeetCallAccessError } = await import('../../lib/call-access');
const { roomRoute } = await import('../room-service');
const {
  activityInstanceActionSchema,
  listMeetingActivityInstances,
  listMeetingWorkspaceItems,
  runMeetingActivityInstanceAction,
} = await import('../activity-instances');
const { workspaceItemPickerQuerySchema } = await import('./picker');

const origin = 'https://meet.test';
const meetingId = '11111111-2222-4333-8444-555555555555';
const wsId = '22222222-3333-4444-8555-666666666666';
const otherWsId = '99999999-3333-4444-8555-666666666666';
const taskId = '44444444-5555-4666-8777-888888888888';
const instanceId = '33333333-4444-4555-8666-777777777777';

const signedIn = (over: Record<string, unknown> = {}) => ({
  user: { id: 'actor-1' },
  meeting: { id: meetingId, ws_id: wsId, name: 'Weekly Sync' },
  canReadWorkspace: true,
  isHost: true,
  displayName: 'Host',
  ...over,
});

const taskRef = (over: Record<string, unknown> = {}) => ({
  app: 'tasks',
  itemKind: 'task',
  wsId,
  itemId: taskId,
  ...over,
});

const linkBody = (metadata: Record<string, unknown>) => ({
  action: 'link',
  activityKind: 'workspace-item',
  title: 'Client title',
  externalResourceId: `${String(metadata.app)}:${String(metadata.itemId)}`,
  metadata,
});

/** The instances POST route, as apps/meet serves it. */
function share(body: unknown) {
  const request = new Request(
    `${origin}/api/meet-call/${meetingId}/activity-instances`,
    {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return roomRoute(request, meetingId, async (access) => {
    const parsed = activityInstanceActionSchema.safeParse(await request.json());
    if (!parsed.success)
      throw new MeetCallAccessError(400, 'Invalid activity instance request');
    return runMeetingActivityInstanceAction(access, parsed.data);
  });
}

/** The workspace-items GET route (the picker). */
function pick(search: string) {
  const request = new Request(
    `${origin}/api/meet-call/${meetingId}/workspace-items?${search}`
  );
  return roomRoute(request, meetingId, (access) => {
    const parsed = workspaceItemPickerQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams)
    );
    if (!parsed.success)
      throw new MeetCallAccessError(400, 'Invalid workspace item request');
    return listMeetingWorkspaceItems(access, parsed.data);
  });
}

/** The instances GET route. */
function listInstances() {
  return roomRoute(
    new Request(`${origin}/api/meet-call/${meetingId}/activity-instances`),
    meetingId,
    (access) => listMeetingActivityInstances(access)
  );
}

/** Status, every header and the exact body bytes. */
async function wire(response: Response) {
  return {
    status: response.status,
    headers: [...response.headers.entries()].sort(),
    body: await response.text(),
  };
}

const storedRow = (metadata: Record<string, unknown>) => ({
  id: instanceId,
  ws_id: wsId,
  series_key: `meeting:${meetingId}`,
  meeting_id: meetingId,
  activity_kind: 'workspace-item',
  title: 'Shared item',
  external_resource_id: taskId,
  metadata,
  is_active: true,
  created_by: 'actor-1',
  created_at: '2026-12-08T00:00:00Z',
  updated_at: '2026-12-08T00:00:00Z',
  last_used_at: '2026-12-08T00:00:00Z',
});

beforeEach(() => {
  fx.stored = [];
  fx.docsEnabled = false;
  fx.access.mockReset().mockResolvedValue(signedIn());
  fx.room.mockReset().mockResolvedValue({});
  fx.rpc
    .mockReset()
    .mockImplementation(async (_name: string, args: { p_metadata?: object }) =>
      storedRow((args.p_metadata as Record<string, unknown>) ?? taskRef())
    );
  fx.perm.mockReset().mockResolvedValue({ data: false, error: null });
  q.readWorkspace
    .mockReset()
    .mockResolvedValue({ personal: false, creatorId: 'owner-1' });
  q.isWorkspaceMember.mockReset().mockResolvedValue(true);
  q.hasWorkspacePermission.mockReset().mockResolvedValue(true);
  q.canReadTasks.mockReset().mockResolvedValue(true);
  q.officeKindEnabled.mockReset().mockResolvedValue(true);
  q.standaloneOfficeKindEnabled.mockReset().mockResolvedValue(true);
  q.readDocuments.mockReset().mockResolvedValue([]);
  q.readOfficeItems.mockReset().mockResolvedValue([]);
  q.readOfficeRoles.mockReset().mockResolvedValue(new Map());
  q.readTasks
    .mockReset()
    .mockResolvedValue([{ id: taskId, title: 'Payroll review' }]);
  q.readCalendarEvents.mockReset().mockResolvedValue([]);
  for (const fn of [
    list.listDocuments,
    list.listOfficeItems,
    list.listOfficeRoles,
    list.listTasks,
    list.listCalendarEvents,
  ])
    fn.mockReset().mockResolvedValue([]);
});

const REFUSAL = {
  status: 403,
  headers: [
    ['cache-control', 'private, no-store'],
    ['content-type', 'application/json'],
  ],
  body: '{"code":"workspace_item_forbidden","error":"Workspace item unavailable"}',
};

const UNAVAILABLE = {
  status: 503,
  headers: REFUSAL.headers,
  body: '{"code":"workspace_item_unavailable","error":"Workspace items are not available yet"}',
};

describe('workspace item denial matrix', () => {
  it('control: a manager who can open the task shares it', async () => {
    const response = await share(linkBody(taskRef()));
    expect(response.status).toBe(200);
    expect(fx.rpc).toHaveBeenCalledWith(
      'upsert_meet_activity_instance',
      expect.objectContaining({ p_metadata: taskRef(), p_title: 'Shared item' })
    );
  });

  it('every refused share and picker list is the same response, byte for byte', async () => {
    const rows: [string, () => void, () => Promise<Response>][] = [
      [
        'signed-in non-member shares',
        () =>
          fx.access.mockResolvedValue(signedIn({ canReadWorkspace: false })),
        () => share(linkBody(taskRef())),
      ],
      [
        'cross-workspace item id',
        () => {},
        () => share(linkBody(taskRef({ wsId: otherWsId }))),
      ],
      [
        'access revoked before the share (tasks read check)',
        () => q.canReadTasks.mockResolvedValue(false),
        () => share(linkBody(taskRef())),
      ],
      [
        'deleted item',
        () => q.readTasks.mockResolvedValue([]),
        () => share(linkBody(taskRef())),
      ],
      [
        'calendar without manage_calendar',
        () => q.hasWorkspacePermission.mockResolvedValue(false),
        () =>
          share(
            linkBody({
              app: 'calendar',
              itemKind: 'event',
              wsId,
              itemId: taskId,
            })
          ),
      ],
      [
        'not allowed to run activities',
        () => fx.access.mockResolvedValue(signedIn({ isHost: false })),
        () => share(linkBody(taskRef())),
      ],
      [
        'signed-in non-member opens the picker',
        () =>
          fx.access.mockResolvedValue(signedIn({ canReadWorkspace: false })),
        () => pick('app=tasks'),
      ],
      [
        'picker without the owning app read check',
        () => q.canReadTasks.mockResolvedValue(false),
        () => pick('app=tasks'),
      ],
    ];
    for (const [label, arrange, act] of rows) {
      vi.clearAllMocks();
      fx.access.mockResolvedValue(signedIn());
      q.readWorkspace.mockResolvedValue({ personal: false, creatorId: 'o' });
      q.isWorkspaceMember.mockResolvedValue(true);
      q.hasWorkspacePermission.mockResolvedValue(true);
      q.canReadTasks.mockResolvedValue(true);
      q.readTasks.mockResolvedValue([{ id: taskId, title: 'Payroll review' }]);
      arrange();
      expect(await wire(await act()), label).toEqual(REFUSAL);
      expect(fx.rpc, label).not.toHaveBeenCalled();
    }
  });

  it('Docs while dark is its own 503 row for every caller, also for crafted requests', async () => {
    const docs = { app: 'docs', itemKind: 'doc', wsId, itemId: taskId };
    const shares: [string, Record<string, unknown>, unknown][] = [
      ['manager', {}, linkBody(docs)],
      ['non-manager', { isHost: false }, linkBody(docs)],
      ['non-member', { canReadWorkspace: false }, linkBody(docs)],
      ['other workspace', {}, linkBody({ ...docs, wsId: otherWsId })],
      [
        'crafted id',
        {},
        {
          ...linkBody(docs),
          externalResourceId: taskId,
          metadata: { app: 'docs' },
        },
      ],
    ];
    for (const [label, actor, body] of shares) {
      fx.access.mockResolvedValue(signedIn(actor));
      expect(await wire(await share(body)), label).toEqual(UNAVAILABLE);
    }
    fx.access.mockResolvedValue(signedIn({ canReadWorkspace: false }));
    expect(await wire(await pick('app=docs')), 'non-member picker').toEqual(
      UNAVAILABLE
    );
    fx.access.mockResolvedValue(signedIn());
    for (const search of [
      'app=docs',
      'app=docs&kind=doc',
      'app=docs&kind=doc&q=payroll&cursor=0',
      'app=docs&q=%25&cursor=1000',
    ]) {
      expect(await wire(await pick(search)), search).toEqual(UNAVAILABLE);
    }
    expect(list.listDocuments).not.toHaveBeenCalled();
    expect(q.readWorkspace).not.toHaveBeenCalled();
    expect(fx.rpc).not.toHaveBeenCalled();
    // A crafted workspace parameter is not accepted at all.
    expect((await pick(`app=docs&wsId=${otherWsId}`)).status).toBe(400);
  });

  it('Docs while dark is the same 503 whether the Doc exists, is missing or is forbidden', async () => {
    const docId = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
    const doc = { app: 'docs', itemKind: 'doc', wsId, itemId: docId };
    const states: [string, () => void][] = [
      [
        'exists and the caller can open it',
        () => {
          q.readDocuments.mockResolvedValue([{ id: docId, title: 'Payroll' }]);
          list.listDocuments.mockResolvedValue([
            { id: docId, name: 'Payroll' },
          ]);
          q.isWorkspaceMember.mockResolvedValue(true);
          q.hasWorkspacePermission.mockResolvedValue(true);
        },
      ],
      [
        'does not exist',
        () => {
          q.readDocuments.mockResolvedValue([]);
          list.listDocuments.mockResolvedValue([]);
        },
      ],
      [
        'exists but the caller cannot open it',
        () => {
          q.readDocuments.mockResolvedValue([{ id: docId, title: 'Payroll' }]);
          list.listDocuments.mockResolvedValue([
            { id: docId, name: 'Payroll' },
          ]);
          q.isWorkspaceMember.mockResolvedValue(false);
          q.hasWorkspacePermission.mockResolvedValue(false);
        },
      ],
      [
        'the lookup fails',
        () => {
          q.readDocuments.mockRejectedValue(new Error('boom'));
          list.listDocuments.mockRejectedValue(new Error('boom'));
        },
      ],
    ];
    for (const [label, arrange] of states) {
      arrange();
      fx.access.mockResolvedValue(signedIn());
      expect(await wire(await share(linkBody(doc))), label).toEqual(
        UNAVAILABLE
      );
      expect(await wire(await pick('app=docs')), `picker, ${label}`).toEqual(
        UNAVAILABLE
      );
    }
    expect(q.readDocuments).not.toHaveBeenCalled();
    expect(list.listDocuments).not.toHaveBeenCalled();
    expect(q.hasWorkspacePermission).not.toHaveBeenCalled();
    expect(q.isWorkspaceMember).not.toHaveBeenCalled();
    expect(fx.rpc).not.toHaveBeenCalled();
  });

  it('a signed-out guest is stopped at the room boundary with one response for every item', async () => {
    fx.access.mockRejectedValue(new MeetCallAccessError(401, 'Sign in'));
    const responses = [
      await wire(await share(linkBody(taskRef()))),
      await wire(await share(linkBody(taskRef({ wsId: otherWsId })))),
      await wire(
        await share(
          linkBody({ app: 'docs', itemKind: 'doc', wsId, itemId: taskId })
        )
      ),
      await wire(await pick('app=tasks')),
      await wire(await listInstances()),
    ];
    for (const response of responses) expect(response).toEqual(responses[0]);
    expect(responses[0]?.status).toBe(401);
    expect(responses[0]?.body).not.toContain('workspace_item');
    expect(q.readWorkspace).not.toHaveBeenCalled();
    expect(fx.rpc).not.toHaveBeenCalled();
  });

  it('a viewer who cannot open the item gets this exact instance payload', async () => {
    fx.access.mockResolvedValue(
      signedIn({ user: { id: 'viewer-2' }, isHost: false })
    );
    q.canReadTasks.mockResolvedValue(false);
    fx.rpc.mockResolvedValue([storedRow(taskRef())]);
    const response = await wire(await listInstances());
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).instances).toEqual([
      {
        id: instanceId,
        seriesKey: `meeting:${meetingId}`,
        meetingId,
        activityKind: 'workspace-item',
        title: 'Shared item',
        externalResourceId: null,
        metadata: {},
        isActive: true,
        createdAt: '2026-12-08T00:00:00Z',
        updatedAt: '2026-12-08T00:00:00Z',
        lastUsedAt: '2026-12-08T00:00:00Z',
        card: { access: 'generic' },
      },
    ]);
    for (const leak of [taskId, wsId, 'Payroll review', 'tasks', 'href'])
      expect(response.body).not.toContain(leak);
  });

  it('access lost after the share, or a deleted item, degrades to the generic card on the next read', async () => {
    fx.rpc.mockResolvedValue([storedRow(taskRef())]);
    const card = async () =>
      JSON.parse((await wire(await listInstances())).body).instances[0].card;
    expect((await card()).access).toBe('full');
    q.canReadTasks.mockResolvedValue(false);
    expect(await card()).toEqual({ access: 'generic' });
    q.canReadTasks.mockResolvedValue(true);
    q.readTasks.mockResolvedValue([]);
    expect(await card()).toEqual({ access: 'generic' });
  });

  it('extra fields on the source row or the stored row never reach the payload', async () => {
    q.readTasks.mockResolvedValue([
      {
        id: taskId,
        title: 'Payroll review',
        description: 'SECRET-DESCRIPTION',
        ws_id: wsId,
      },
    ]);
    fx.rpc.mockResolvedValue([
      storedRow(taskRef()),
      {
        ...storedRow({ ...taskRef(), title: 'SECRET-TITLE', href: 'x' }),
        id: '55555555-6666-4777-8888-999999999999',
        is_active: false,
      },
    ]);
    const { body } = await wire(await listInstances());
    const [full, forged] = JSON.parse(body).instances;
    expect(full.card).toEqual({
      access: 'full',
      app: 'tasks',
      itemKind: 'task',
      title: 'Payroll review',
      href: `https://tasks.tuturuuu.com/${wsId}/tasks/${taskId}`,
    });
    expect(forged.card).toEqual({ access: 'generic' });
    for (const leak of ['SECRET-DESCRIPTION', 'SECRET-TITLE', '"href":"x"'])
      expect(body).not.toContain(leak);
  });

  it('ships with Docs enabled (kill-switch remains tested above)', async () => {
    const actual = await vi.importActual<
      typeof import('../../workspace-items/constants')
    >('../../workspace-items/constants');
    expect(actual.WORKSPACE_ITEM_DOCS_ENABLED).toBe(true);
  });
});
