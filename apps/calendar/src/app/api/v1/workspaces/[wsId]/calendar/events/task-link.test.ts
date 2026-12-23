// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeSupabase,
  writesTo,
} from '@/lib/calendar/test-fixtures/fake-supabase';

vi.mock('server-only', () => ({}));

const WS = '00000000-0000-4000-8000-0000000000a1';
const OTHER_OK = '00000000-0000-4000-8000-0000000000a2';
const FOREIGN = '00000000-0000-4000-8000-0000000000a3';
const USER = '00000000-0000-4000-8000-0000000000b1';
const T_OWN = '00000000-0000-4000-8000-0000000000c1';
const T_ALLOWED = '00000000-0000-4000-8000-0000000000c2';
const T_FOREIGN = '00000000-0000-4000-8000-0000000000c3';
const T_UNKNOWN = '00000000-0000-4000-8000-0000000000c6';

const mocks = vi.hoisted(() => ({ db: null as any }));

vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: async () => ({
    sbAdmin: mocks.db.client,
    userId: USER,
    wsId: WS,
  }),
}));
vi.mock(
  '@/lib/calendar/google-color-operations/retained-generation-request-access',
  () => ({ getCalendarRetainedGeneration: async () => null })
);
vi.mock('@/lib/calendar/source-resolver', () => ({
  resolveCalendarSource: async () => ({
    provider: 'tuturuuu',
    workspaceCalendarId: null,
  }),
}));
vi.mock('@/lib/calendar/sync-preferences', () => ({
  getCalendarSyncPreferences: async () => ({ settingsAvailable: false }),
  resolveOutboundSyncSource: async () => null,
}));
vi.mock('@/lib/calendar/provider-writes', () => ({
  createProviderEvent: vi.fn(),
}));
vi.mock('@/lib/calendar/google-source-color-refresh', () => ({
  refreshOwnedGoogleSourceColor: vi.fn(),
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventsFromStorage: async (events: unknown) => events,
  encryptEventForStorage: async (_ws: string, event: object) => ({
    ...event,
    is_encrypted: false,
  }),
  getWorkspaceKeyForWrite: async () => null,
}));

import { POST } from './route';

function createEvent(taskId: string) {
  return POST(
    new Request(
      `https://calendar.test/api/v1/workspaces/${WS}/calendar/events`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Focus',
          start_at: '2026-12-20T09:00:00.000Z',
          end_at: '2026-12-20T10:00:00.000Z',
          task_id: taskId,
        }),
      }
    ),
    { params: Promise.resolve({ wsId: WS }) }
  );
}

beforeEach(() => {
  const workspace = (id: string) => ({ id, personal: false, creator_id: null });
  mocks.db = fakeSupabase({
    workspaces: [WS, OTHER_OK, FOREIGN].map(workspace),
    workspace_members: [
      { ws_id: WS, user_id: USER },
      { ws_id: OTHER_OK, user_id: USER },
    ],
    tasks: [
      { id: T_OWN, name: 'own', ws_id: WS },
      { id: T_ALLOWED, name: 'allowed', ws_id: OTHER_OK },
      { id: T_FOREIGN, name: 'foreign', ws_id: FOREIGN },
    ],
  });
});

describe('workspace calendar event task link', () => {
  it('refuses a task of a workspace the caller is not in, like a missing one', async () => {
    const foreign = await createEvent(T_FOREIGN);
    const foreignBody = await foreign.json();
    const missing = await createEvent(T_UNKNOWN);

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(foreign.status);
    expect(await missing.json()).toEqual(foreignBody);
    expect(
      writesTo(mocks.db.queries, 'workspace_calendar_events', 'insert')
    ).toEqual([]);
  });

  it.each([
    ['its own workspace', T_OWN],
    ['another workspace the caller is in', T_ALLOWED],
  ])('links a task of %s', async (_name, taskId) => {
    const response = await createEvent(taskId);

    expect(response.status).toBe(201);
    const [insert] = writesTo(
      mocks.db.queries,
      'workspace_calendar_events',
      'insert'
    );
    expect(insert?.values).toMatchObject({ task_id: taskId, ws_id: WS });
  });
});
