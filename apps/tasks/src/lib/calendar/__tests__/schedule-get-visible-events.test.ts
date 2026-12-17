import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_OK = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FOREIGN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failMembers: false,
}));

/**
 * Read-only stand-in for the service-role client: top-level `eq` filters
 * apply, embedded records come from the seeded rows.
 */
function readClient() {
  return {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const run = () => {
        if (table === 'workspace_members' && mocks.failMembers)
          return { data: null, error: new Error('lookup failed') };
        const data = (mocks.tables[table] ?? []).filter((row) =>
          filters.every(([column, value]) => row[column] === value)
        );
        return { data, error: null };
      };
      const builder: any = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        maybeSingle: async () => {
          const result = run();
          return { data: result.data?.[0] ?? null, error: result.error };
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(run()).then(resolve),
      };
      return builder;
    },
  };
}

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (handler: unknown) => handler,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => readClient()),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/lib/calendar/task-scheduler', () => ({ scheduleTask: vi.fn() }));

function link(eventId: string, wsId: string) {
  return {
    task_id: TASK_ID,
    scheduled_minutes: 60,
    completed: false,
    workspace_calendar_events: {
      id: eventId,
      title: eventId,
      start_at: '2026-12-20T09:00:00.000Z',
      end_at: '2026-12-20T10:00:00.000Z',
      color: 'BLUE',
      ws_id: wsId,
    },
  };
}

async function getSchedule() {
  const { GET } =
    await import('@/app/api/v1/workspaces/[wsId]/tasks/[taskId]/schedule/route');
  const response = await (GET as any)(
    new Request(
      `https://tasks.example.com/api/v1/workspaces/${WS}/tasks/${TASK_ID}/schedule`
    ),
    { supabase: readClient(), user: { id: USER_ID } },
    { wsId: WS, taskId: TASK_ID }
  );
  const body = await response.json();
  return body.events.map((event: { id: string }) => event.id);
}

describe('task schedule GET shows only events the viewer may see', () => {
  beforeEach(() => {
    mocks.failMembers = false;
    mocks.tables = {
      tasks: [
        {
          id: TASK_ID,
          name: 'Write report',
          task_lists: { id: 'list', workspace_boards: { ws_id: WS } },
        },
      ],
      workspaces: [WS, OTHER_OK, FOREIGN].map((id) => ({
        id,
        personal: false,
        creator_id: null,
      })),
      workspace_members: [
        { ws_id: WS, user_id: USER_ID },
        { ws_id: OTHER_OK, user_id: USER_ID },
      ],
      task_calendar_events: [
        link('own-event', WS),
        link('other-ok-event', OTHER_OK),
        link('foreign-event', FOREIGN),
      ],
      workspace_calendar_events: [],
    };
  });

  it('a member of another workspace cannot show its events on this workspace task', async () => {
    expect(await getSchedule()).toEqual(['own-event', 'other-ok-event']);
  });

  it('hides events of other workspaces when the access lookup fails', async () => {
    mocks.failMembers = true;
    expect(await getSchedule()).toEqual(['own-event']);
  });
});
