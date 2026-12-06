import {
  createAppSessionToken,
  verifyAppSessionRequest,
} from '@tuturuuu/auth/app-session';
import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  normalize: vi.fn(),
  membership: vi.fn(),
  resolveAuth: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalize,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.resolveAuth,
}));

import {
  authorizeCalendarEventManagement,
  isMeetingCalendarEvent,
} from './calendar-event-permission';

const ACTOR = '00000000-0000-4000-8000-000000004a01';
const TEAM = '00000000-0000-4000-8000-000000004a03';
const EVENT = '00000000-0000-4000-8000-000000004a05';
const SECRET = 'synthetic-calendar-meet-write-test-secret';
const supabase = { from: vi.fn(), rpc: vi.fn() };
const writeOptions = { allowMeetMeetingWrite: true };

function request(targetApp = 'meet', method = 'POST') {
  const { token } = createAppSessionToken(
    { targetApp, userId: ACTOR },
    { secret: SECRET }
  );
  return new Request('https://calendar.example.invalid/api/guests', {
    method,
    headers: { cookie: `tuturuuu_app_session=${token}` },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', SECRET);
  supabase.rpc.mockResolvedValue({ data: true, error: null });
  mocks.normalize.mockImplementation(async (id: string) => id);
  mocks.membership.mockResolvedValue({ ok: true });
  mocks.admin.mockResolvedValue({ syntheticAdmin: true });
  mocks.resolveAuth.mockImplementation(async (req, options) => {
    const session = verifyAppSessionRequest(req, options.allowAppSessionAuth);
    return session.ok
      ? { ok: true, user: { id: session.claims.sub }, supabase }
      : {
          ok: false,
          response: NextResponse.json(
            { error: 'Unauthorized' },
            { status: 401 }
          ),
        };
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('signed Meet meeting-event write admission', () => {
  it('admits a Meet write with the option and still checks manage_calendar', async () => {
    const result = await authorizeCalendarEventManagement(
      request(),
      TEAM,
      writeOptions
    );
    expect(result).toMatchObject({ userId: ACTOR, wsId: TEAM, viaMeet: true });
    expect(mocks.membership).toHaveBeenCalledWith({
      wsId: TEAM,
      userId: ACTOR,
      supabase,
    });
    expect(supabase.rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_ws_id: TEAM,
      p_user_id: ACTOR,
      p_permission: 'manage_calendar',
    });
  });

  it('refuses a Meet write without the option', async () => {
    const result = await authorizeCalendarEventManagement(request(), TEAM);
    expect('error' in result && result.error.status).toBe(401);
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('does not widen Meet reads through the write option', async () => {
    const result = await authorizeCalendarEventManagement(
      request('meet', 'GET'),
      TEAM,
      writeOptions
    );
    expect('error' in result && result.error.status).toBe(401);
  });

  it('refuses a Meet writer without Calendar permission', async () => {
    supabase.rpc.mockResolvedValue({ data: false, error: null });
    const result = await authorizeCalendarEventManagement(
      request(),
      TEAM,
      writeOptions
    );
    expect('error' in result && result.error.status).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('rejects a Meet audience resolved to a different actor', async () => {
    mocks.resolveAuth.mockResolvedValue({
      ok: true,
      user: { id: 'another-actor' },
      supabase,
    });
    const result = await authorizeCalendarEventManagement(
      request(),
      TEAM,
      writeOptions
    );
    expect('error' in result && result.error.status).toBe(401);
  });

  it('omits viaMeet for callers without the write option', async () => {
    const result = await authorizeCalendarEventManagement(
      request('calendar'),
      TEAM
    );
    expect(result).toMatchObject({ userId: ACTOR, wsId: TEAM });
    expect(result).not.toHaveProperty('viaMeet');
  });

  it('marks Calendar sessions as not coming from Meet', async () => {
    const result = await authorizeCalendarEventManagement(
      request('calendar'),
      TEAM,
      writeOptions
    );
    expect(result).toMatchObject({ viaMeet: false });
  });
});

describe('isMeetingCalendarEvent', () => {
  function admin(row: unknown, error: unknown = null) {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data: row, error }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    return { client: { from: vi.fn().mockReturnValue(query) }, query };
  }

  it('accepts a meeting event in the same workspace', async () => {
    const { client, query } = admin({
      scheduling_metadata: { type: 'tuturuuu_meeting', meeting_id: 'm-1' },
    });
    await expect(
      isMeetingCalendarEvent(client as never, TEAM, EVENT)
    ).resolves.toBe(true);
    expect(query.eq).toHaveBeenCalledWith('id', EVENT);
    expect(query.eq).toHaveBeenCalledWith('ws_id', TEAM);
  });

  it.each([
    null,
    { scheduling_metadata: null },
    { scheduling_metadata: { type: 'task', meeting_id: 'm-1' } },
    { scheduling_metadata: { type: 'tuturuuu_meeting' } },
    { scheduling_metadata: ['tuturuuu_meeting'] },
  ])('rejects %j', async (row) => {
    const { client } = admin(row);
    await expect(
      isMeetingCalendarEvent(client as never, TEAM, EVENT)
    ).resolves.toBe(false);
  });

  it('surfaces a lookup failure', async () => {
    const { client } = admin(null, { message: 'unavailable' });
    await expect(
      isMeetingCalendarEvent(client as never, TEAM, EVENT)
    ).rejects.toMatchObject({ message: 'unavailable' });
  });
});
