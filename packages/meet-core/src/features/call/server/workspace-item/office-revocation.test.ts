import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Revoked Office access through the real Meet routes. The handlers, the access
 * rule and every query are real; only the database client, the room worker and
 * the caller's session are faked. The fake database keeps state, so a revoke
 * made through the share route decides the next read and save.
 */

type Row = Record<string, unknown>;

const fx = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  /** Users holding `manage_documents`, and the workspaces' hosts. */
  managers: new Set<string>(),
  instances: [] as Record<string, unknown>[],
  access: vi.fn(),
  privateRpc: vi.fn(),
  saves: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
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
  callRoomService: async () => ({}),
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {
    constructor(public status: number) {
      super('rpc-error');
    }
  },
  accountPrivateRpc: fx.privateRpc,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async (input: {
    wsId: string;
    userId: string;
  }) => ({
    ok: (fx.tables.workspace_members ?? []).some(
      (row) => row.ws_id === input.wsId && row.user_id === input.userId
    ),
  }),
}));
vi.mock('../../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  DOCS_URL: 'https://tuturuuu.com/docs',
  SHEETS_URL: 'https://tuturuuu.com/sheets',
  SLIDES_URL: 'https://tuturuuu.com/slides',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  const from = (table: string) => {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let patch: Record<string, unknown> | null = null;
    let remove = false;
    const run = () => {
      const rows = fx.tables[table] ?? [];
      const hit = rows.filter((row) => filters.every((test) => test(row)));
      if (remove) fx.tables[table] = rows.filter((row) => !hit.includes(row));
      if (patch) for (const row of hit) Object.assign(row, patch);
      return hit;
    };
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      range: () => query,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return query;
      },
      is: (column: string, value: unknown) => {
        filters.push((row) => (row[column] ?? null) === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return query;
      },
      update: (value: Record<string, unknown>) => {
        patch = value;
        return query;
      },
      delete: () => {
        remove = true;
        return query;
      },
      upsert: async (row: Record<string, unknown>) => {
        fx.tables[table] = [
          ...(fx.tables[table] ?? []).filter(
            (old) => old.item_id !== row.item_id || old.user_id !== row.user_id
          ),
          { ...row },
        ];
        return { error: null };
      },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      // oxlint-disable-next-line unicorn/no-thenable -- a query is awaited
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: run(), error: null }).then(resolve),
    };
    return query;
  };
  const client = {
    from,
    rpc: async (_name: string, args: Record<string, unknown>) => ({
      data:
        args.p_permission === 'manage_documents' &&
        fx.managers.has(String(args.p_user_id)),
      error: null,
    }),
    schema: () => ({
      from,
      rpc: (name: string, args: Record<string, unknown>) => ({
        single: async () => {
          fx.saves(name, args);
          return { data: { status: 'saved', revision: 2 }, error: null };
        },
      }),
    }),
  };
  return { createAdminClient: async () => client };
});

const { MeetCallAccessError } = await import('../../lib/call-access');
const { roomRoute } = await import('../room-service');
const {
  activityInstanceActionSchema,
  listMeetingWorkspaceItems,
  runMeetingActivityInstanceAction,
} = await import('../activity-instances');
const { workspaceItemPickerQuerySchema } = await import('./picker');
const content =
  await import('../../../../routes/api/meet-call/[meetingId]/workspace-items/content/route');
const sharing =
  await import('../../../../routes/api/meet-call/[meetingId]/workspace-items/share/route');

const origin = 'https://meet.test';
const meetingId = '11111111-2222-4333-8444-555555555555';
const otherMeetingId = '11111111-2222-4333-8444-666666666666';
const wsId = '22222222-3333-4444-8555-666666666666';
const otherWsId = '99999999-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const instanceId = '33333333-4444-4555-8666-777777777777';
const unknownInstanceId = '33333333-4444-4555-8666-888888888888';
const creatorId = 'aaaaaaaa-1111-4111-8111-111111111111';
const adminId = 'bbbbbbbb-1111-4111-8111-111111111111';
const memberId = 'cccccccc-1111-4111-8111-111111111111';

const APPS = [
  ['sheets', 'sheet', 'sheet'],
  ['slides', 'deck', 'slides'],
] as const;

const params = (id = meetingId) => ({
  params: Promise.resolve({ meetingId: id }),
});
const url = (path: string, id = meetingId) =>
  `${origin}/api/meet-call/${id}/${path}`;
const send = (path: string, method: string, body: unknown, id = meetingId) =>
  new Request(url(path, id), {
    method,
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const metadata = (over: Row = {}) => ({
  app: 'sheets',
  itemKind: 'sheet',
  wsId,
  itemId,
  ...over,
});
const save = (over: Row = {}) => ({
  app: 'sheets',
  instanceId,
  content: { cells: 1 },
  contentSchemaVersion: 1,
  baseRevision: 1,
  ...over,
});

/** The caller for the next requests. Membership comes from the database. */
function signInAs(userId: string, over: Row = {}) {
  fx.access.mockImplementation(async (id: string) => ({
    user: { id: userId },
    meeting: { id, ws_id: wsId, name: 'Weekly Sync' },
    canReadWorkspace: (fx.tables.workspace_members ?? []).some(
      (row) => row.ws_id === wsId && row.user_id === userId
    ),
    isHost: true,
    displayName: 'Caller',
    ...over,
  }));
}

const read = (instance = instanceId, id = meetingId) =>
  content.GET(
    new Request(url(`workspace-items/content?instanceId=${instance}`, id)),
    params(id)
  );
const write = (over: Row = {}, id = meetingId) =>
  content.PUT(
    send('workspace-items/content', 'PUT', save(over), id),
    params(id)
  );
const readShare = (instance = instanceId, id = meetingId) =>
  sharing.GET(
    new Request(url(`workspace-items/share?instanceId=${instance}`, id)),
    params(id)
  );
const changeShare = (mutation: Row, id = meetingId) =>
  sharing.POST(
    send('workspace-items/share', 'POST', { instanceId, ...mutation }, id),
    params(id)
  );
/** The picker and link routes, as apps/meet serves them. */
const pick = (app: string) =>
  roomRoute(
    new Request(url(`workspace-items?app=${app}`)),
    meetingId,
    (access) =>
      listMeetingWorkspaceItems(
        access,
        workspaceItemPickerQuerySchema.parse({ app })
      )
  );
const link = (ref: Row) =>
  roomRoute(send('activity-instances', 'POST', {}), meetingId, (access) =>
    runMeetingActivityInstanceAction(
      access,
      activityInstanceActionSchema.parse({
        action: 'link',
        activityKind: 'workspace-item',
        title: 'Client title',
        externalResourceId: `${String(ref.app)}:${itemId}`,
        metadata: ref,
      })
    )
  );

const item = () => fx.tables.office_items?.[0] as Row;
const roleOf = (userId: string) =>
  (fx.tables.office_item_members ?? []).find((row) => row.user_id === userId)
    ?.role;
const setRole = (userId: string, role: string | null) => {
  fx.tables.office_item_members = [
    ...(fx.tables.office_item_members ?? []).filter(
      (row) => row.user_id !== userId
    ),
    ...(role ? [{ item_id: itemId, user_id: userId, role }] : []),
  ];
};
const leaveWorkspace = (userId: string) => {
  fx.tables.workspace_members = (fx.tables.workspace_members ?? []).filter(
    (row) => row.user_id !== userId
  );
};

async function expectRefused(response: Response, label?: string) {
  expect(response.status, label).toBe(403);
  expect(await response.json(), label).toEqual({
    code: 'workspace_item_forbidden',
    error: 'Workspace item unavailable',
  });
}

function useApp(app: string, itemKind: string, kind: string) {
  item().kind = kind;
  for (const row of fx.instances) row.metadata = metadata({ app, itemKind });
}

/** Everything a caller could change by getting past a refusal. */
const snapshot = () =>
  structuredClone({
    items: fx.tables.office_items,
    roles: fx.tables.office_item_members,
  });

beforeEach(() => {
  fx.managers = new Set();
  fx.saves.mockReset();
  fx.access.mockReset();
  fx.tables = {
    workspaces: [
      { id: wsId, personal: false, creator_id: 'owner-1' },
      { id: otherWsId, personal: false, creator_id: 'owner-1' },
    ],
    workspace_members: [creatorId, adminId, memberId].map((user_id) => ({
      ws_id: wsId,
      user_id,
      type: 'MEMBER',
    })),
    users: [],
    office_items: [
      {
        id: itemId,
        ws_id: wsId,
        kind: 'sheet',
        title: 'Payroll',
        content: { cells: 0 },
        content_schema: 'sheet',
        content_schema_version: 1,
        revision: 1,
        visibility: 'restricted',
        share_token: null,
        created_by: creatorId,
        updated_at: '2026-12-22T00:00:00Z',
      },
    ],
    office_item_members: [
      { item_id: itemId, user_id: creatorId, role: 'admin' },
      { item_id: itemId, user_id: adminId, role: 'admin' },
    ],
  };
  fx.instances = [
    {
      id: instanceId,
      ws_id: wsId,
      series_key: `meeting:${meetingId}`,
      meeting_id: meetingId,
      activity_kind: 'workspace-item',
      title: 'Shared item',
      external_resource_id: itemId,
      metadata: metadata(),
      is_active: true,
      created_by: adminId,
      created_at: '2026-12-22T00:00:00Z',
      updated_at: '2026-12-22T00:00:00Z',
      last_used_at: '2026-12-22T00:00:00Z',
    },
  ];
  fx.privateRpc
    .mockReset()
    .mockImplementation(async (name: string, args: Row) =>
      name === 'list_meet_activity_instances'
        ? fx.instances.filter((row) => row.meeting_id === args.p_meeting_id)
        : fx.instances[0]
    );
});

describe.each(APPS)('restricted %s and its creator', (app, itemKind, kind) => {
  beforeEach(() => useApp(app, itemKind, kind));

  const paths: [string, () => Promise<Response>][] = [
    ['link', () => link(metadata({ app, itemKind }))],
    ['read', () => read()],
    ['save', () => write({ app })],
    ['read sharing', () => readShare()],
    [
      'widen visibility',
      () => changeShare({ action: 'visibility', visibility: 'workspace' }),
    ],
    [
      'grant',
      () => changeShare({ action: 'grant', userId: memberId, role: 'editor' }),
    ],
    ['revoke', () => changeShare({ action: 'revoke', userId: memberId })],
  ];

  it('control: a creator who holds the admin role can use every path', async () => {
    signInAs(creatorId);
    expect((await (await pick(app)).json()).rows).toHaveLength(1);
    for (const [label, act] of paths)
      expect((await act()).status, label).toBe(200);
  });

  it.each([
    ['a member', () => {}],
    ['a member with manage_documents', () => fx.managers.add(creatorId)],
  ])(
    'a creator whose role was removed is refused everywhere: %s',
    async (_label, arrange) => {
      arrange();
      setRole(creatorId, null);
      signInAs(creatorId);
      const before = snapshot();

      expect((await (await pick(app)).json()).rows).toEqual([]);
      for (const [label, act] of paths) await expectRefused(await act(), label);

      expect(snapshot()).toEqual(before);
      expect(fx.saves).not.toHaveBeenCalled();
      expect(fx.privateRpc).not.toHaveBeenCalledWith(
        'upsert_meet_activity_instance',
        expect.anything()
      );
    }
  );

  it('a former member is refused at the route, even with a leftover admin role', async () => {
    leaveWorkspace(creatorId);
    signInAs(creatorId);
    const before = snapshot();
    await expectRefused(await pick(app), 'picker');
    for (const [label, act] of paths) await expectRefused(await act(), label);
    expect(snapshot()).toEqual(before);
    expect(fx.saves).not.toHaveBeenCalled();
  });

  it('a creator keeps only the role they still hold', async () => {
    setRole(creatorId, 'viewer');
    signInAs(creatorId);
    const response = await read();
    expect(response.status).toBe(200);
    expect((await response.json()).access).toEqual({
      canRead: true,
      canEdit: false,
      canManage: false,
    });
    await expectRefused(await write({ app }), 'save');
    await expectRefused(await readShare(), 'read sharing');
  });
});

describe('sharing changes made in a call', () => {
  it('a successful revoke deletes the role and refuses the next read and save', async () => {
    setRole(memberId, 'editor');
    signInAs(memberId);
    expect((await read()).status).toBe(200);
    expect((await write()).status).toBe(200);
    expect(fx.saves).toHaveBeenCalledTimes(1);

    signInAs(adminId);
    const revoked = await changeShare({ action: 'revoke', userId: memberId });
    expect(revoked.status).toBe(200);
    expect(
      (await revoked.json()).members.map((row: Row) => row.userId)
    ).toEqual([creatorId, adminId]);
    expect(roleOf(memberId)).toBeUndefined();
    expect(roleOf(creatorId)).toBe('admin');

    signInAs(memberId);
    await expectRefused(await read(), 'read');
    await expectRefused(await write(), 'save');
    expect(fx.saves).toHaveBeenCalledTimes(1);
  });

  it('revoking a role on a workspace item leaves only member reading', async () => {
    item().visibility = 'workspace';
    setRole(memberId, 'editor');
    signInAs(adminId);
    expect(
      (await changeShare({ action: 'revoke', userId: memberId })).status
    ).toBe(200);

    signInAs(memberId);
    const response = await read();
    expect(response.status).toBe(200);
    expect((await response.json()).access).toEqual({
      canRead: true,
      canEdit: false,
      canManage: false,
    });
    await expectRefused(await write(), 'save');
  });

  it('restricting a public item clears its share link and closes member reading', async () => {
    item().visibility = 'public';
    item().share_token = 'live-link';
    signInAs(memberId);
    expect((await read()).status).toBe(200);

    signInAs(adminId);
    const response = await changeShare({
      action: 'visibility',
      visibility: 'restricted',
    });
    expect(response.status).toBe(200);
    expect((await response.json()).visibility).toBe('restricted');
    expect(item()).toMatchObject({
      visibility: 'restricted',
      share_token: null,
      updated_by: adminId,
    });

    signInAs(memberId);
    await expectRefused(await read(), 'read');
  });

  it('the creator and item admins cannot be revoked from a call', async () => {
    signInAs(adminId);
    await expectRefused(
      await changeShare({ action: 'revoke', userId: creatorId })
    );
    signInAs(creatorId);
    await expectRefused(
      await changeShare({ action: 'revoke', userId: adminId })
    );
    expect(roleOf(creatorId)).toBe('admin');
    expect(roleOf(adminId)).toBe('admin');
  });
});

describe('share and content route boundaries', () => {
  const routes = (
    instance = instanceId,
    id = meetingId
  ): [string, () => Promise<Response>][] => [
    ['read', () => read(instance, id)],
    ['save', () => write({ instanceId: instance }, id)],
    ['read sharing', () => readShare(instance, id)],
    [
      'change sharing',
      () =>
        changeShare(
          {
            action: 'grant',
            instanceId: instance,
            userId: memberId,
            role: 'viewer',
          },
          id
        ),
    ],
  ];

  async function expectUnchanged(
    calls: [string, () => Promise<Response>][],
    check: (response: Response, label: string) => Promise<void>
  ) {
    const before = snapshot();
    for (const [label, act] of calls) await check(await act(), label);
    expect(snapshot()).toEqual(before);
    expect(fx.saves).not.toHaveBeenCalled();
  }

  it('a signed-out guest gets 401', async () => {
    fx.access.mockRejectedValue(new MeetCallAccessError(401, 'Sign in'));
    await expectUnchanged(routes(), async (response, label) => {
      expect(response.status, label).toBe(401);
      expect(await response.text(), label).not.toContain('workspace_item');
    });
  });

  it('a signed-in outsider is refused, even as host with an item role', async () => {
    const outsiderId = 'dddddddd-1111-4111-8111-111111111111';
    setRole(outsiderId, 'admin');
    signInAs(outsiderId);
    await expectUnchanged(routes(), expectRefused);
  });

  it('a wrong instance and an instance of another meeting are refused', async () => {
    signInAs(adminId);
    await expectUnchanged(routes(unknownInstanceId), expectRefused);
    await expectUnchanged(routes(instanceId, otherMeetingId), expectRefused);
  });

  it('a stored item from another workspace is refused', async () => {
    for (const row of fx.instances)
      row.metadata = metadata({ wsId: otherWsId });
    signInAs(adminId);
    await expectUnchanged(routes(), expectRefused);
  });
});
