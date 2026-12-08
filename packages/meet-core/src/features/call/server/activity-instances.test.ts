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

describe('activity-instances server service', () => {
  it('normalizes stage activity ids to persisted DB kinds', () => {
    expect(mod.normalizeMeetActivityKind('board')).toBe('board');
    expect(mod.normalizeMeetActivityKind('programming')).toBe('programming');
    expect(mod.normalizeMeetActivityKind('tool:live-flashcards')).toBe(
      'live-flashcards'
    );
    expect(mod.normalizeMeetActivityKind('tool:polls')).toBe('polls');
    expect(mod.normalizeMeetActivityKind('unknown-activity')).toBeNull();
  });

  it('rejects guests and non-workspace members on list and mutate', async () => {
    for (const actor of [guest(), member({ canReadWorkspace: false })]) {
      await expect(
        mod.listMeetingActivityInstances(actor, 'live-flashcards')
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        mod.runMeetingActivityInstanceAction(actor, {
          action: 'ensure',
          activityKind: 'live-flashcards',
          title: 'Deck',
        })
      ).rejects.toMatchObject({ status: 403 });
    }
    expect(fx.rpc).not.toHaveBeenCalled();
  });

  it('lists persisted series instances and resolves active instance', async () => {
    fx.rpc.mockResolvedValue([
      row({ id: instanceId, is_active: true, title: 'Active Deck' }),
      row({
        id: '55555555-6666-4777-8888-999999999999',
        is_active: false,
        title: 'Older Deck',
      }),
    ]);
    const result = await mod.listMeetingActivityInstances(
      member({ isHost: false }),
      'live-flashcards'
    );
    expect(fx.room).toHaveBeenCalledWith(expect.anything(), {
      action: 'programming.read',
    });
    expect(result.canManage).toBe(false);
    expect(result.seriesKey).toBe('project:series-1');
    expect(result.activeInstanceId).toBe(instanceId);
    expect(result.instances).toHaveLength(2);
  });

  it('maps ensure, create, link, switch, and update to the actor-bound RPCs', async () => {
    fx.rpc.mockResolvedValue(row());
    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'ensure',
      activityKind: 'live-flashcards',
      title: 'Week 1 Deck',
      metadata: { cards: [] },
    });
    expect(fx.rpc).toHaveBeenLastCalledWith('upsert_meet_activity_instance', {
      p_actor_id: 'actor-1',
      p_meeting_id: meetingId,
      p_activity_kind: 'live-flashcards',
      p_title: 'Week 1 Deck',
      p_external_resource_id: null,
      p_metadata: { cards: [] },
      p_mode: 'reuse_or_create',
    });

    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'create',
      activityKind: 'live-game',
      title: 'Trivia #2',
    });
    expect(fx.rpc).toHaveBeenLastCalledWith('upsert_meet_activity_instance', {
      p_actor_id: 'actor-1',
      p_meeting_id: meetingId,
      p_activity_kind: 'live-game',
      p_title: 'Trivia #2',
      p_external_resource_id: null,
      p_metadata: {},
      p_mode: 'create_fresh',
    });

    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'link',
      activityKind: 'board',
      title: 'Linked Board',
      externalResourceId: resourceId,
    });
    expect(fx.rpc).toHaveBeenLastCalledWith('upsert_meet_activity_instance', {
      p_actor_id: 'actor-1',
      p_meeting_id: meetingId,
      p_activity_kind: 'board',
      p_title: 'Linked Board',
      p_external_resource_id: resourceId,
      p_metadata: {},
      p_mode: 'link_or_activate',
    });

    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'switch',
      instanceId,
    });
    expect(fx.rpc).toHaveBeenLastCalledWith('activate_meet_activity_instance', {
      p_actor_id: 'actor-1',
      p_meeting_id: meetingId,
      p_instance_id: instanceId,
    });

    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'update',
      instanceId,
      title: 'Renamed Deck',
      metadata: { cards: [{ front: 'A', back: 'B' }] },
    });
    expect(fx.rpc).toHaveBeenLastCalledWith(
      'update_meet_activity_instance_state',
      {
        p_actor_id: 'actor-1',
        p_meeting_id: meetingId,
        p_instance_id: instanceId,
        p_title: 'Renamed Deck',
        p_metadata: { cards: [{ front: 'A', back: 'B' }] },
      }
    );
  });

  it('refuses a save whose expected active instance is no longer active', async () => {
    const other = '55555555-6666-4777-8888-999999999999';
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances'
        ? [
            row({ is_active: false }),
            row({ id: other, is_active: true, title: 'Other deck' }),
          ]
        : row()
    );
    await expect(
      mod.runMeetingActivityInstanceAction(member(), {
        action: 'update',
        instanceId,
        metadata: { cards: [] },
        expectedActiveInstanceId: instanceId,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(fx.rpc).not.toHaveBeenCalledWith(
      'update_meet_activity_instance_state',
      expect.anything()
    );

    // Still active: the save goes through.
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances' ? [row()] : row()
    );
    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'update',
      instanceId,
      metadata: { cards: [] },
      expectedActiveInstanceId: instanceId,
    });
    expect(fx.rpc).toHaveBeenLastCalledWith(
      'update_meet_activity_instance_state',
      expect.objectContaining({ p_instance_id: instanceId })
    );
  });

  it('merges a metadata patch into the stored metadata instead of a stale copy', async () => {
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances'
        ? [
            row({
              metadata: {
                cards: [{ front: 'Fresh', back: 'Server copy' }],
                position: 3,
                progress: { participants: 1, mastered: 0, known: 1, total: 2 },
              },
            }),
          ]
        : row()
    );
    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'update',
      instanceId,
      activityKind: 'live-flashcards',
      metadataPatch: { position: 0, progress: null },
    });
    expect(fx.rpc).toHaveBeenCalledWith(
      'list_meet_activity_instances',
      expect.objectContaining({ p_activity_kind: 'live-flashcards' })
    );
    expect(fx.rpc).toHaveBeenLastCalledWith(
      'update_meet_activity_instance_state',
      expect.objectContaining({
        p_metadata: {
          cards: [{ front: 'Fresh', back: 'Server copy' }],
          position: 0,
        },
      })
    );
    expect(
      mod.activityInstanceActionSchema.safeParse({
        action: 'update',
        instanceId,
        metadata: {},
        metadataPatch: { archived: true },
      }).success
    ).toBe(false);
  });

  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects a metadata patch with the reserved key %s',
    (key) => {
      const metadataPatch = JSON.parse(`{"${key}":{"polluted":true}}`);
      expect(
        mod.activityInstanceActionSchema.safeParse({
          action: 'update',
          instanceId,
          metadataPatch,
        }).success
      ).toBe(false);
      expect(
        mod.activityInstanceActionSchema.safeParse({
          action: 'update',
          instanceId,
          metadataPatch: { position: 0, progress: null },
        }).success
      ).toBe(true);
    }
  );

  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects the reserved key %s in whole metadata records',
    (key) => {
      const metadata = { [key]: 'reserved' };
      const board = { activityKind: 'board', title: 'Board' };
      const actions = [
        { action: 'ensure', ...board, metadata },
        { action: 'create', ...board, metadata },
        { action: 'link', ...board, externalResourceId: resourceId, metadata },
        { action: 'update', instanceId, metadata },
      ];

      for (const action of actions) {
        expect(
          mod.activityInstanceActionSchema.safeParse(action),
          action.action
        ).toMatchObject({
          success: false,
          error: {
            issues: [{ path: ['metadata'], message: 'Reserved metadata key' }],
          },
        });
      }
    }
  );

  it('keeps null values and nested data in a full metadata replacement', () => {
    const action = {
      action: 'update',
      instanceId,
      metadata: { position: null, options: { constructor: 'label' } },
    };

    expect(mod.activityInstanceActionSchema.parse(action)).toEqual(action);
  });

  it('refuses to archive the active instance', async () => {
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances' ? [row()] : row()
    );
    await expect(
      mod.runMeetingActivityInstanceAction(member(), {
        action: 'update',
        instanceId,
        metadataPatch: { archived: true },
      })
    ).rejects.toMatchObject({ status: 409 });
    // A non-manager is refused before learning the deck is active.
    await expect(
      mod.runMeetingActivityInstanceAction(member({ isHost: false }), {
        action: 'update',
        instanceId,
        metadataPatch: { archived: true },
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(fx.rpc).not.toHaveBeenCalledWith(
      'update_meet_activity_instance_state',
      expect.anything()
    );
    // An inactive instance archives, and restoring the active one is fine.
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances'
        ? [row({ is_active: false })]
        : row()
    );
    await mod.runMeetingActivityInstanceAction(member(), {
      action: 'update',
      instanceId,
      metadataPatch: { archived: true },
    });
    expect(fx.rpc).toHaveBeenLastCalledWith(
      'update_meet_activity_instance_state',
      expect.objectContaining({
        p_metadata: expect.objectContaining({ archived: true }),
      })
    );
  });

  it('refuses a patch that would grow the stored metadata past the limit', async () => {
    fx.rpc.mockImplementation(async (name: string) =>
      name === 'list_meet_activity_instances'
        ? [row({ metadata: { cards: 'x'.repeat(40_000) } })]
        : row()
    );
    await expect(
      mod.runMeetingActivityInstanceAction(member(), {
        action: 'update',
        instanceId,
        metadataPatch: { notes: 'y'.repeat(30_000) },
      })
    ).rejects.toMatchObject({ status: 413 });
    expect(fx.rpc).not.toHaveBeenCalledWith(
      'update_meet_activity_instance_state',
      expect.anything()
    );
  });

  it.each(['ensure', 'create', 'link'] as const)(
    'keeps programming links out of the generic %s action',
    async (action) => {
      await expect(
        mod.runMeetingActivityInstanceAction(member(), {
          action,
          activityKind: 'programming',
          title: 'Playground',
          externalResourceId: resourceId,
        })
      ).rejects.toMatchObject({ status: 400 });
      expect(fx.rpc).not.toHaveBeenCalled();
    }
  );

  it('validates action payloads strictly', () => {
    const parse = mod.activityInstanceActionSchema.safeParse;
    expect(
      parse({
        action: 'ensure',
        activityKind: 'board',
        title: '   ',
      }).success
    ).toBe(false);
    expect(
      parse({
        action: 'switch',
        instanceId: 'not-a-uuid',
      }).success
    ).toBe(false);
    expect(
      parse({
        action: 'create',
        activityKind: 'board',
        title: 'Board',
        wsId,
      }).success
    ).toBe(false);
  });
});
