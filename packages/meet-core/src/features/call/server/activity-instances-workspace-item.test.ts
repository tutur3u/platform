import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  stored: [] as Record<string, unknown>[],
  room: vi.fn(),
  rpc: vi.fn(),
  perm: vi.fn(),
  resolve: vi.fn(),
  docsEnabled: true,
}));

vi.mock('server-only', () => ({}));
vi.mock('./room-service', () => ({ callRoomService: fx.room }));
vi.mock('../lib/call-access', () => ({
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
vi.mock('./workspace-item/access', () => ({
  resolveWorkspaceItems: fx.resolve,
}));
vi.mock('./workspace-item/queries', () => ({}));
vi.mock('../workspace-items/constants', () => ({
  get WORKSPACE_ITEM_DOCS_ENABLED() {
    return fx.docsEnabled;
  },
}));
vi.mock('./workspace-item/picker-queries', () => ({}));
vi.mock('../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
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

const mod = await import('./activity-instances');

const meetingId = '11111111-2222-4333-8444-555555555555';
const wsId = '22222222-3333-4444-8555-666666666666';
const instanceId = '33333333-4444-4555-8666-777777777777';
const resourceId = '44444444-5555-4666-8777-888888888888';
const otherWs = '99999999-8888-4777-8666-555555555555';

const row = (over: Record<string, unknown> = {}) => ({
  id: instanceId,
  ws_id: wsId,
  series_key: `project:series-1`,
  meeting_id: meetingId,
  activity_kind: 'live-flashcards',
  title: 'Week 1 Deck',
  external_resource_id: null,
  metadata: { cards: [{ front: 'Q1', back: 'A1' }] },
  is_active: true,
  created_by: 'actor-1',
  created_at: '2026-11-29T00:00:00Z',
  updated_at: '2026-11-29T00:00:00Z',
  last_used_at: '2026-11-29T00:00:00Z',
  ...over,
});

const member = (over: Record<string, unknown> = {}) =>
  ({
    user: { id: 'actor-1' },
    meeting: { id: meetingId, ws_id: wsId, name: 'Weekly Sync' },
    canReadWorkspace: true,
    isHost: true,
    displayName: 'Host',
    ...over,
  }) as never;

const guest = () =>
  ({
    guest: true,
    user: { id: 'guest-1' },
    meeting: { id: meetingId, ws_id: wsId, name: 'Weekly Sync' },
    canReadWorkspace: false,
    isHost: false,
    displayName: 'Guest',
  }) as never;

beforeEach(() => {
  fx.stored = [];
  fx.room.mockReset().mockResolvedValue({});
  fx.rpc.mockReset();
  fx.perm.mockReset().mockResolvedValue({ data: false, error: null });
  fx.resolve.mockReset().mockResolvedValue([]);
  fx.docsEnabled = true;
});

describe('workspace-item activity', () => {
  const itemId = '66666666-7777-4888-8999-aaaaaaaaaaaa';
  const secret = 'Payroll review';
  const ref = { app: 'docs', itemKind: 'doc', wsId, itemId };
  const wiRow = (over: Record<string, unknown> = {}) =>
    row({
      activity_kind: 'workspace-item',
      title: secret,
      external_resource_id: itemId,
      metadata: ref,
      created_by: 'actor-1',
      ...over,
    });
  const deckRow = () =>
    row({ id: '55555555-6666-4777-8888-999999999999', is_active: false });
  const full = {
    access: 'full',
    app: 'docs',
    itemKind: 'doc',
    title: 'Q4 plan',
    href: `https://tuturuuu.com/${wsId}/documents/${itemId}`,
  };

  const listAs = async (actor: never) => {
    fx.rpc.mockResolvedValue([wiRow(), deckRow()]);
    return mod.listMeetingActivityInstances(actor);
  };

  it('accepts the kind in the schema and keeps old kinds unchanged', () => {
    expect(mod.normalizeMeetActivityKind('workspace-item')).toBe(
      'workspace-item'
    );
    expect(mod.MEET_ACTIVITY_KINDS).toContain('live-flashcards');
  });

  it('the sharer sees a full card; nothing else about the item is sent', async () => {
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    const result = await listAs(member());
    expect(fx.resolve).toHaveBeenCalledWith('actor-1', [ref]);
    expect(result.instances[0]).toMatchObject({
      activityKind: 'workspace-item',
      title: 'Shared item',
      metadata: {},
      externalResourceId: null,
      card: full,
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    // Other kinds pass through unchanged.
    expect(result.instances[1]).toMatchObject({
      title: 'Week 1 Deck',
      metadata: { cards: [{ front: 'Q1', back: 'A1' }] },
    });
    expect(result.instances[1]).not.toHaveProperty('card');
  });

  it('a member who can open the item sees the full card', async () => {
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    const result = await listAs(
      member({ user: { id: 'member-2' }, isHost: false })
    );
    expect(fx.resolve).toHaveBeenCalledWith('member-2', [ref]);
    expect(result.instances[0]?.card).toEqual(full);
  });

  it('a member without access gets only the generic card', async () => {
    fx.resolve.mockResolvedValue([null]);
    const result = await listAs(
      member({ user: { id: 'member-3' }, isHost: false })
    );
    expect(result.instances[0]?.card).toEqual({ access: 'generic' });
    const json = JSON.stringify(result);
    for (const leak of [itemId, secret, 'Q4 plan', '"docs"', 'documents'])
      expect(json).not.toContain(leak);
  });

  it('signed-in non-members and guests are refused before any read', async () => {
    for (const actor of [
      member({ user: { id: 'outsider-1' }, canReadWorkspace: false }),
      guest(),
    ]) {
      await expect(listAs(actor)).rejects.toMatchObject({ status: 403 });
    }
    expect(fx.room).not.toHaveBeenCalled();
    expect(fx.resolve).not.toHaveBeenCalled();
  });

  it('a revoked viewer degrades on the next read (no cache)', async () => {
    fx.resolve.mockResolvedValueOnce([{ title: 'Q4 plan', personal: false }]);
    expect((await listAs(member())).instances[0]?.card).toEqual(full);
    fx.resolve.mockResolvedValueOnce([null]);
    expect((await listAs(member())).instances[0]?.card).toEqual({
      access: 'generic',
    });
    expect(fx.resolve).toHaveBeenCalledTimes(2);
  });

  it('links after the access check and stores only the reference', async () => {
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    fx.rpc.mockResolvedValue(wiRow({ title: 'Shared item' }));
    const result = await mod.runMeetingActivityInstanceAction(member(), {
      action: 'link',
      activityKind: 'workspace-item',
      title: 'Client supplied title',
      externalResourceId: itemId,
      metadata: ref,
    });
    expect(fx.rpc).toHaveBeenCalledWith('upsert_meet_activity_instance', {
      p_actor_id: 'actor-1',
      p_meeting_id: meetingId,
      p_activity_kind: 'workspace-item',
      p_title: 'Shared item',
      p_external_resource_id: itemId,
      p_metadata: ref,
      p_mode: 'link_or_activate',
    });
    expect(result.instance.card).toEqual(full);
  });

  it('refuses a forbidden or missing item, and a non-manager, identically', async () => {
    const attempt = (actor: never) =>
      mod
        .runMeetingActivityInstanceAction(actor, {
          action: 'link',
          activityKind: 'workspace-item',
          title: 'x',
          externalResourceId: itemId,
          metadata: ref,
        })
        .catch((error: { status: number; message: string; code?: string }) => ({
          status: error.status,
          message: error.message,
          code: error.code,
        }));
    fx.resolve.mockResolvedValue([null]);
    const forbidden = await attempt(member());
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    const nonManager = await attempt(member({ isHost: false }));
    expect(forbidden).toEqual({
      status: 403,
      message: 'Workspace item unavailable',
      code: 'workspace_item_forbidden',
    });
    expect(nonManager).toEqual(forbidden);
    expect(fx.rpc).not.toHaveBeenCalled();
  });

  it('refuses an item from another workspace with the same refusal', async () => {
    const otherWsId = '99999999-3333-4444-8555-666666666666';
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    const share = (metadata: Record<string, unknown>) =>
      mod
        .runMeetingActivityInstanceAction(member(), {
          action: 'link',
          activityKind: 'workspace-item',
          title: 'x',
          externalResourceId: itemId,
          metadata,
        })
        .catch((error: { status: number; message: string; code?: string }) => ({
          status: error.status,
          message: error.message,
          code: error.code,
        }));
    fx.resolve.mockResolvedValueOnce([null]);
    const forbidden = await share(ref);
    const foreign = await share({ ...ref, wsId: otherWsId });
    expect(foreign).toEqual({
      status: 403,
      message: 'Workspace item unavailable',
      code: 'workspace_item_forbidden',
    });
    expect(foreign).toEqual(forbidden);
    // The foreign workspace is never looked up and nothing is stored.
    expect(fx.resolve).toHaveBeenCalledTimes(1);
    expect(fx.rpc).not.toHaveBeenCalled();
  });

  it('holds Docs: sharing is unavailable, other apps and existing Doc cards still work', async () => {
    fx.docsEnabled = false;
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    for (const actor of [
      member(),
      member({ isHost: false }),
      member({ user: { id: 'outsider-1' }, canReadWorkspace: false }),
    ])
      await expect(
        mod.runMeetingActivityInstanceAction(actor, {
          action: 'link',
          activityKind: 'workspace-item',
          title: 'x',
          externalResourceId: `docs:${itemId}`,
          metadata: ref,
        })
      ).rejects.toMatchObject({
        status: 503,
        code: 'workspace_item_unavailable',
      });
    expect(fx.rpc).not.toHaveBeenCalled();
    // A Doc shared before the hold keeps resolving for viewers who can open it.
    expect((await listAs(member())).instances[0]?.card).toEqual(full);
    const event = { app: 'calendar', itemKind: 'event', wsId, itemId };
    fx.rpc.mockResolvedValue(wiRow({ metadata: event }));
    const shared = await mod.runMeetingActivityInstanceAction(member(), {
      action: 'link',
      activityKind: 'workspace-item',
      title: 'Standup',
      externalResourceId: `calendar:${itemId}`,
      metadata: { ...event, date: '2026-12-08T09:00:00.000Z' },
    });
    expect(fx.rpc).toHaveBeenLastCalledWith(
      'upsert_meet_activity_instance',
      expect.objectContaining({
        p_external_resource_id: itemId,
        p_metadata: event,
      })
    );
    expect(shared.instance.card).toMatchObject({ access: 'full' });
  });

  it('accepts <app>:<itemId> ids for a workspace item link only', () => {
    const link = (activityKind: string, externalResourceId: string) =>
      mod.activityInstanceActionSchema.safeParse({
        action: 'link',
        activityKind,
        title: 'x',
        externalResourceId,
      }).success;
    expect(link('workspace-item', `calendar:${itemId}`)).toBe(true);
    expect(link('workspace-item', itemId)).toBe(true);
    expect(link('workspace-item', `drive:${itemId}`)).toBe(false);
    expect(link('workspace-item', 'calendar:not-a-uuid')).toBe(false);
    expect(link('board', `calendar:${itemId}`)).toBe(false);
    expect(link('board', itemId)).toBe(true);
  });

  it('pre-migration schema answers workspace_item_unavailable', async () => {
    const { AccountServiceError } =
      await import('@tuturuuu/utils/account-benefits-server');
    fx.resolve.mockResolvedValue([{ title: 'Q4 plan', personal: false }]);
    fx.rpc.mockRejectedValue(new AccountServiceError(400 as never));
    await expect(
      mod.runMeetingActivityInstanceAction(member(), {
        action: 'link',
        activityKind: 'workspace-item',
        title: 'x',
        externalResourceId: itemId,
        metadata: ref,
      })
    ).rejects.toMatchObject({
      status: 503,
      code: 'workspace_item_unavailable',
    });
  });

  it('refuses ensure, create and metadata rewrites of a workspace item', async () => {
    for (const action of [
      { action: 'ensure', activityKind: 'workspace-item', title: 'x' },
      { action: 'create', activityKind: 'workspace-item', title: 'x' },
      {
        action: 'update',
        instanceId,
        activityKind: 'workspace-item',
        metadata: { ...ref, href: 'https://evil.example' },
      },
      {
        action: 'update',
        instanceId,
        activityKind: 'workspace-item',
        metadataPatch: { itemId: resourceId },
      },
    ] as const) {
      await expect(
        mod.runMeetingActivityInstanceAction(member(), action as never)
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(fx.rpc).not.toHaveBeenCalled();
  });

  const stored = (over: Record<string, unknown> = {}) => ({
    id: instanceId,
    ws_id: wsId,
    activity_kind: 'workspace-item',
    series_key: 'project:series-1',
    ...over,
  });
  const decks = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      row({
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        series_key: 'project:series-1',
        is_active: false,
      })
    );
  const listAndUpdate = (rows: unknown[], updated: unknown = row()) =>
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances' ? rows : updated
    );
  const updates = () =>
    fx.rpc.mock.calls.filter(
      ([name]) => name === 'update_meet_activity_instance_state'
    );
  const rewrites = [
    { action: 'update', instanceId, metadata: { ...ref, wsId: resourceId } },
    { action: 'update', instanceId, metadataPatch: { wsId: resourceId } },
    {
      action: 'update',
      instanceId,
      activityKind: 'live-flashcards',
      metadata: { ...ref, wsId: resourceId },
    },
    {
      action: 'update',
      instanceId,
      activityKind: 'live-flashcards',
      metadataPatch: { wsId: resourceId },
    },
  ] as const;

  it('refuses a metadata rewrite of a stored workspace item whatever kind the client names', async () => {
    fx.stored = [stored()];
    listAndUpdate([wiRow(), deckRow()]);
    for (const action of rewrites) {
      await expect(
        mod.runMeetingActivityInstanceAction(member(), action as never)
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(updates()).toHaveLength(0);
  });

  it('refuses the rewrite when the item is not among the first 50 rows of the series', async () => {
    fx.stored = [stored()];
    listAndUpdate(decks(50));
    for (const action of rewrites) {
      await expect(
        mod.runMeetingActivityInstanceAction(member(), action as never)
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(updates()).toHaveLength(0);
  });

  it('still updates a row that is not a workspace item, also past the first 50 rows', async () => {
    const deckId = '55555555-6666-4777-8888-999999999999';
    fx.stored = [stored({ id: deckId, activity_kind: 'live-flashcards' })];
    listAndUpdate([wiRow(), deckRow()], row({ id: deckId }));
    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'update',
      instanceId: deckId,
      metadata: { cards: [] },
    });
    expect(updates()).toHaveLength(1);
    listAndUpdate(decks(50), row({ id: deckId }));
    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'update',
      instanceId: deckId,
      metadata: { cards: [] },
    });
    expect(updates()).toHaveLength(2);
  });

  it('treats an id of another workspace or another series as not found', async () => {
    listAndUpdate([wiRow(), deckRow()]);
    for (const other of [
      stored({ ws_id: otherWs }),
      stored({ series_key: 'project:another-series' }),
    ]) {
      fx.stored = [other];
      fx.rpc.mockClear();
      await mod.runMeetingActivityInstanceAction(member(), {
        action: 'update',
        instanceId,
        metadata: { cards: [] },
      });
      expect(updates()).toHaveLength(1);
    }
  });

  it('switching to a workspace item returns the redacted card', async () => {
    fx.resolve.mockResolvedValue([null]);
    fx.rpc.mockResolvedValue(wiRow());
    const result = await mod.runMeetingActivityInstanceAction(member(), {
      action: 'switch',
      instanceId,
    });
    expect(result.instance).toMatchObject({
      title: 'Shared item',
      metadata: {},
      externalResourceId: null,
      card: { access: 'generic' },
    });
  });
});
