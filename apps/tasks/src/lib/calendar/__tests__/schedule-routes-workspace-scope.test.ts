import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeSchedulerStore,
  eventDeletes,
  hasFilter,
  touchedEventWorkspaces,
} from './fake-scheduler-store';

const WS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-14T09:00:00.000Z');

const mocks = vi.hoisted(() => ({
  store: null as any,
  memberOf: new Set<string>(),
}));

// The handler receives the client app-session admission builds: service-role,
// so only the scheduler's own filters keep it inside the verified workspace.
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (handler: unknown) => handler,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => mocks.store.client),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(async ({ wsId }: { wsId: string }) =>
    mocks.memberOf.has(wsId) ? { ok: true } : { ok: false }
  ),
}));

vi.mock('@/lib/workspace-encryption', () => ({
  getWorkspaceKey: vi.fn(async () => null),
  encryptEventForStorage: vi.fn(
    async (_wsId: string, data: { title: string; description: string }) => ({
      ...data,
      is_encrypted: false,
    })
  ),
}));

vi.mock('@/lib/calendar/unified-scheduler', () => ({
  scheduleWorkspace: vi.fn(),
}));

function at(hoursFromNow: number) {
  return new Date(NOW.getTime() + hoursFromNow * 3_600_000).toISOString();
}

function event(id: string, wsId: string, startHours: number) {
  return {
    id,
    ws_id: wsId,
    start_at: at(startHours),
    end_at: at(startHours + 1),
  };
}

function seed() {
  return createFakeSchedulerStore({
    tasks: [
      {
        id: TASK_ID,
        name: 'Urgent',
        end_date: at(24),
        task_lists: { id: 'list-a', workspace_boards: { ws_id: WS_A } },
      },
      { id: 'task-later-a', end_date: null },
      { id: 'task-foreign-b', end_date: null },
    ],
    events: [
      event('a-less-urgent', WS_A, 2),
      event('a-own-future', WS_A, 6),
      event('b-foreign-blocker', WS_B, 2),
      event('b-own-task-other-member', WS_B, 6),
    ],
    links: [
      {
        task_id: 'task-later-a',
        event_id: 'a-less-urgent',
        scheduled_minutes: 60,
      },
      { task_id: TASK_ID, event_id: 'a-own-future', scheduled_minutes: 60 },
      {
        task_id: 'task-foreign-b',
        event_id: 'b-foreign-blocker',
        scheduled_minutes: 60,
      },
      {
        task_id: TASK_ID,
        event_id: 'b-own-task-other-member',
        scheduled_minutes: 60,
      },
    ],
    settings: [
      {
        task_id: TASK_ID,
        user_id: USER_ID,
        total_duration: 1,
        is_splittable: false,
        calendar_hours: 'work_hours',
        auto_schedule: false,
      },
    ],
    workspaces: [
      { id: WS_A, personal: true, workspace_members: { user_id: USER_ID } },
    ],
  });
}

type Handler = (
  request: Request,
  context: { user: { id: string }; supabase: unknown },
  params: Record<string, string>
) => Promise<Response>;

async function postWorkspaceRoute(wsId: string) {
  const { POST } =
    await import('@/app/api/v1/workspaces/[wsId]/tasks/[taskId]/schedule/route');
  return (POST as unknown as Handler)(
    new Request('http://localhost/schedule', { method: 'POST' }),
    { user: { id: USER_ID }, supabase: mocks.store.client },
    { wsId, taskId: TASK_ID }
  );
}

async function postPersonalRoute() {
  const { POST } =
    await import('@/app/api/v1/users/me/tasks/[taskId]/schedule/route');
  return (POST as unknown as Handler)(
    new Request('http://localhost/schedule', { method: 'POST' }),
    { user: { id: USER_ID }, supabase: mocks.store.client },
    { taskId: TASK_ID }
  );
}

function expectForeignEventsIntact() {
  const remaining = mocks.store.events().map((row: { id: string }) => row.id);
  expect(remaining).toContain('b-foreign-blocker');
  expect(remaining).toContain('b-own-task-other-member');
}

describe('task schedule routes on a service-role session client', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    mocks.store = seed();
    mocks.memberOf = new Set([WS_A]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('workspace route keeps an urgent schedule inside the verified workspace', async () => {
    const response = await postWorkspaceRoute(WS_A);

    expect(response.status).toBe(200);
    expect([...touchedEventWorkspaces(mocks.store)]).toEqual([WS_A]);
    const deletes = eventDeletes(mocks.store);
    expect(deletes.length).toBeGreaterThan(0);
    for (const entry of deletes) {
      expect(hasFilter(entry, 'ws_id', WS_A)).toBe(true);
    }
    const remaining = mocks.store.events().map((row: { id: string }) => row.id);
    expect(remaining).not.toContain('a-less-urgent');
    expectForeignEventsIntact();
  });

  it('workspace route refuses a workspace the caller is not a member of', async () => {
    const response = await postWorkspaceRoute(WS_B);

    expect(response.status).toBe(403);
    expect(eventDeletes(mocks.store)).toHaveLength(0);
    expectForeignEventsIntact();
  });

  it('personal route only touches the caller personal workspace', async () => {
    const response = await postPersonalRoute();

    expect(response.status).toBe(200);
    expect([...touchedEventWorkspaces(mocks.store)]).toEqual([WS_A]);
    const deletes = eventDeletes(mocks.store);
    expect(deletes.length).toBeGreaterThan(0);
    for (const entry of deletes) {
      expect(hasFilter(entry, 'ws_id', WS_A)).toBe(true);
    }
    expectForeignEventsIntact();
  });
});
