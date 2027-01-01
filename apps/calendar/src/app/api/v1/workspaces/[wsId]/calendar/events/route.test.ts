import { createAppSessionToken } from '@tuturuuu/auth/app-session';
import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createInvitedMeeting: vi.fn(),
  createProviderEvent: vi.fn(),
  decryptEvents: vi.fn(),
  deduplicateEvents: vi.fn(),
  encryptEvent: vi.fn(),
  getSyncPreferences: vi.fn(),
  getWorkspaceKey: vi.fn(),
  invitedEvents: vi.fn(),
  membership: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  resolveAuth: vi.fn(),
  resolveOutboundSource: vi.fn(),
  resolveSource: vi.fn(),
  refreshSource: vi.fn(),
  retained: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.resolveAuth,
}));
vi.mock(
  '@/lib/calendar/google-color-operations/retained-generation-request-access',
  () => ({
    getCalendarRetainedGeneration: mocks.retained,
  })
);

vi.mock('@/lib/calendar/event-deduplication', () => ({
  deduplicateCalendarEvents: mocks.deduplicateEvents,
}));
vi.mock('@/lib/calendar/provider-writes', () => ({
  createProviderEvent: mocks.createProviderEvent,
}));
vi.mock('@/lib/calendar/source-resolver', () => ({
  resolveCalendarSource: mocks.resolveSource,
}));
vi.mock('@/lib/calendar/google-source-color-refresh', () => ({
  refreshOwnedGoogleSourceColor: mocks.refreshSource,
}));
vi.mock('@/lib/calendar/sync-preferences', () => ({
  getCalendarSyncPreferences: mocks.getSyncPreferences,
  resolveOutboundSyncSource: mocks.resolveOutboundSource,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventsFromStorage: mocks.decryptEvents,
  encryptEventForStorage: mocks.encryptEvent,
  getWorkspaceKeyForWrite: mocks.getWorkspaceKey,
}));

vi.mock('@/lib/calendar/invitations/invited-events-read', () => ({
  readInvitedEventsForPersonalCalendar: mocks.invitedEvents,
}));

vi.mock('@/lib/calendar/create-invited-meeting', async (original) => ({
  ...(await original<typeof import('@/lib/calendar/create-invited-meeting')>()),
  createInvitedMeeting: mocks.createInvitedMeeting,
}));

import { MeetingCreateError } from '@/lib/calendar/create-invited-meeting';
import {
  cacheFailureModes,
  failingSourceColorCache,
  privateCacheFailure,
} from '@/lib/calendar/test-fixtures/source-color-cache';
import { GET, POST } from './route';

const WS_ID = '00000000-0000-4000-8000-000000008611';
const USER_ID = '00000000-0000-4000-8000-000000008601';

function params(wsId = WS_ID) {
  return { params: Promise.resolve({ wsId }) };
}

function request(method: string, body?: unknown) {
  return new Request(
    `https://calendar.test/api/v1/workspaces/${WS_ID}/calendar/events?start_at=2026-08-10T00%3A00%3A00.000Z&end_at=2026-08-11T00%3A00%3A00.000Z`,
    {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers:
        body === undefined ? undefined : { 'content-type': 'application/json' },
    }
  );
}

function getQueryResult(data: unknown[] = []) {
  let cursor: { start: string; id: string } | undefined;
  const query: any = {
    eq: vi.fn(() => query),
    gt: vi.fn(() => query),
    lt: vi.fn(() => query),
    order: vi.fn(() => query),
    or: vi.fn((filter: string) => {
      const match = filter.match(
        /^start_at\.gt\.("[^"]+"),and\(start_at\.eq\.("[^"]+"),id\.gt\.("[^"]+")\)$/
      );
      if (!match || match[1] !== match[2]) throw new Error('Invalid cursor');
      cursor = { start: JSON.parse(match[1]!), id: JSON.parse(match[3]!) };
      return query;
    }),
    limit: vi.fn(async (count: number) => {
      const remaining = cursor
        ? data.filter((row) => {
            const event = row as { start_at: string; id: string };
            return (
              event.start_at > cursor!.start ||
              (event.start_at === cursor!.start && event.id > cursor!.id)
            );
          })
        : data;
      return { data: remaining.slice(0, count), error: null };
    }),
    select: vi.fn(() => query),
  };
  return query;
}

function insertQueryResult(data: unknown) {
  const single = vi.fn(async () => ({ data, error: null }));
  const select = vi.fn(() => ({ single }));
  const insert = vi.fn(() => ({ select }));
  return { insert, select, single };
}

describe('workspace calendar event collection authorization', () => {
  it.each(['GET', 'POST'])(
    'opts only GET into signed Meet reads (%s)',
    async (method) => {
      const secret = 'synthetic-calendar-route-test-secret';
      vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', secret);
      const { token } = createAppSessionToken(
        { targetApp: 'meet', userId: USER_ID },
        { secret }
      );
      mocks.resolveAuth.mockResolvedValue({
        ok: false,
        response: NextResponse.json({ error: 'Denied' }, { status: 401 }),
      });
      const req = new Request('https://calendar.example.invalid/api/events', {
        method,
        headers: { cookie: `tuturuuu_app_session=${token}` },
      });
      await (method === 'GET' ? GET(req, params()) : POST(req, params()));
      expect(mocks.resolveAuth).toHaveBeenCalledWith(req, {
        allowAppSessionAuth: {
          targetApp:
            method === 'GET'
              ? ['calendar', 'tasks', 'meet']
              : ['calendar', 'tasks'],
        },
      });
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
    }
  );
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED', 'false');
    mocks.retained.mockResolvedValue(null);
    mocks.invitedEvents.mockResolvedValue([]);
    mocks.resolveAuth.mockResolvedValue({
      ok: true,
      supabase: { rpc: vi.fn(async () => ({ data: true, error: null })) },
      user: { id: USER_ID },
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(WS_ID);
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.deduplicateEvents.mockImplementation((events) => events);
    mocks.decryptEvents.mockImplementation(async (events) => events);
    mocks.resolveSource.mockResolvedValue({
      provider: 'tuturuuu',
      workspaceCalendarId: null,
    });
    mocks.getSyncPreferences.mockResolvedValue({ settingsAvailable: false });
    mocks.resolveOutboundSource.mockResolvedValue(null);
    mocks.getWorkspaceKey.mockResolvedValue(null);
    mocks.encryptEvent.mockImplementation(async (_wsId, event) => ({
      ...event,
      is_encrypted: false,
    }));
  });

  afterEach(() => vi.unstubAllEnvs());

  const invitationBody = {
    title: 'Planning',
    start_at: '2026-11-01T05:30:00.000Z',
    end_at: '2026-11-01T07:30:00.000Z',
    requestId: '01996d00-0000-7000-8000-000000000001',
    invitation: {
      guests: [{ email: 'guest@example.com', optional: true }],
      timeZone: 'America/New_York',
    },
    source: {
      provider: 'google',
      connectionId: '00000000-0000-4000-8000-000000008631',
    },
  };

  it.each(cacheFailureModes)(
    'persists provider creation when optional cache fails: %s',
    async (mode) => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const actual = await vi.importActual<
        typeof import('@/lib/calendar/google-source-color-refresh')
      >('@/lib/calendar/google-source-color-refresh');
      mocks.refreshSource.mockImplementationOnce(
        actual.refreshOwnedGoogleSourceColor
      );
      const choice = {
        connectionId: invitationBody.source.connectionId,
        kind: 'event',
        id: '7',
      };
      const source = {
        provider: 'google',
        connectionId: choice.connectionId,
        externalCalendarId: 'primary',
        workspaceCalendarId: null,
      };
      const query = insertQueryResult({ id: 'created' });
      const admin = {
        from: vi.fn((table: string) =>
          table === 'calendar_connections'
            ? failingSourceColorCache(mode)
            : query
        ),
      };
      const color = {
        version: 1,
        calendar_id: 'primary',
        color_id: '7',
        event_label_id: null,
        inherited: false,
        background: '#46d6db',
        foreground: '#000000',
        resolution: 'event',
      };
      mocks.createAdminClient.mockResolvedValue(admin);
      mocks.resolveSource.mockResolvedValue(source);
      mocks.createProviderEvent.mockResolvedValue({
        provider: 'google',
        externalCalendarId: 'primary',
        externalEventId: 'provider-created',
        googleColor: color,
        googleSourceColor: '#f691b2',
      });
      const response = await POST(
        request('POST', {
          ...invitationBody,
          invitation: undefined,
          requestId: undefined,
          color: 'CYAN',
          scheduling_metadata: { google_color: { background: '#ffffff' } },
        }),
        params()
      );
      expect(response.status).toBe(201);
      expect(warning).toHaveBeenCalledExactlyOnceWith(
        'Google source color refresh failed'
      );
      expect(JSON.stringify(warning.mock.calls)).not.toContain(
        privateCacheFailure
      );
      warning.mockRestore();
      expect(mocks.createProviderEvent).toHaveBeenCalledWith({
        source,
        event: expect.objectContaining({
          color: 'CYAN',
          providerColor: undefined,
        }),
      });
      expect(query.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          color: 'CYAN',
          scheduling_metadata: { google_color: color },
          external_event_id: 'provider-created',
        })
      );
      expect(mocks.refreshSource).toHaveBeenCalledWith({
        sbAdmin: admin,
        wsId: WS_ID,
        source,
        background: '#f691b2',
      });
    }
  );

  it.each([
    {
      providerColor: {
        connectionId: invitationBody.source.connectionId,
        kind: 'inherit',
      },
      color: 'BLUE',
    },
    {
      providerColor: {
        connectionId: '00000000-0000-4000-8000-000000008632',
        kind: 'inherit',
      },
    },
    {
      providerColor: {
        connectionId: invitationBody.source.connectionId,
        kind: 'inherit',
        background: '#ffffff',
      },
    },
  ])(
    'rejects ambiguous, foreign or untrusted creation choices before provider writes',
    async (choice) => {
      vi.stubEnv('CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED', 'true');
      mocks.createAdminClient.mockResolvedValue({ from: vi.fn() });
      mocks.resolveSource.mockResolvedValue({
        provider: 'google',
        connectionId: invitationBody.source.connectionId,
        workspaceCalendarId: null,
      });
      const response = await POST(
        request('POST', {
          ...invitationBody,
          invitation: undefined,
          ...choice,
        }),
        params()
      );
      expect(response.status).toBe(400);
      expect(mocks.createProviderEvent).not.toHaveBeenCalled();
    }
  );

  it('blocks the new provider-color namespace while disabled before any provider write', async () => {
    const admin = { from: vi.fn() };
    mocks.createAdminClient.mockResolvedValue(admin);
    const response = await POST(
      request('POST', {
        ...invitationBody,
        invitation: undefined,
        providerColor: {
          connectionId: invitationBody.source.connectionId,
          kind: 'inherit',
        },
      }),
      params()
    );
    expect(response.status).toBe(409);
    expect(mocks.resolveSource).not.toHaveBeenCalled();
    expect(mocks.createProviderEvent).not.toHaveBeenCalled();
    expect(mocks.getWorkspaceKey).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('blocks an invitation with a retained retry identity even while disabled', async () => {
    const admin = { from: vi.fn() };
    mocks.createAdminClient.mockResolvedValue(admin);
    mocks.retained.mockResolvedValue({ generation: '1', pending: true });
    const req = request('POST', invitationBody);
    const response = await POST(req, params());
    expect(response.status).toBe(409);
    expect(mocks.retained).toHaveBeenCalledWith(
      req,
      WS_ID,
      invitationBody.requestId
    );
    expect(mocks.createInvitedMeeting).not.toHaveBeenCalled();
    expect(mocks.createProviderEvent).not.toHaveBeenCalled();
    expect(mocks.getWorkspaceKey).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('routes explicit invitations through the durable send operation', async () => {
    const admin = { from: vi.fn() };
    mocks.createAdminClient.mockResolvedValue(admin);
    mocks.createInvitedMeeting.mockResolvedValue({ id: 'created' });
    const response = await POST(request('POST', invitationBody), params());
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.createInvitedMeeting).toHaveBeenCalledWith(
      expect.objectContaining({
        sbAdmin: admin,
        userId: USER_ID,
        wsId: WS_ID,
        input: expect.objectContaining({
          color: 'BLUE',
          requestId: invitationBody.requestId,
          invitation: invitationBody.invitation,
        }),
      })
    );
    expect(mocks.createProviderEvent).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  it.each(['blue', ' Blue ', 'BLUE'])(
    'normalizes invitation color %s before delivery',
    async (color) => {
      mocks.createAdminClient.mockResolvedValue({ from: vi.fn() });
      mocks.createInvitedMeeting.mockResolvedValue({ id: 'created' });
      const response = await POST(
        request('POST', { ...invitationBody, color }),
        params()
      );
      expect(response.status).toBe(201);
      expect(mocks.createInvitedMeeting).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({ color: 'BLUE' }),
        })
      );
    }
  );
  it.each(['ultraviolet', '', '#0000ff'])(
    'rejects invalid color %s before provider side effects',
    async (color) => {
      const admin = { from: vi.fn() };
      mocks.createAdminClient.mockResolvedValue(admin);
      const response = await POST(
        request('POST', { ...invitationBody, color }),
        params()
      );
      expect(response.status).toBe(400);
      expect(mocks.createInvitedMeeting).not.toHaveBeenCalled();
      expect(mocks.createProviderEvent).not.toHaveBeenCalled();
      expect(admin.from).not.toHaveBeenCalled();
    }
  );

  it('rejects invitations without a retry identity before sending', async () => {
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn() });
    const response = await POST(
      request('POST', { ...invitationBody, requestId: undefined }),
      params()
    );
    expect(response.status).toBe(400);
    expect(mocks.createInvitedMeeting).not.toHaveBeenCalled();
    expect(mocks.createProviderEvent).not.toHaveBeenCalled();
  });

  it('preserves safe delivery error status and disables response caching', async () => {
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn() });
    mocks.createInvitedMeeting.mockRejectedValueOnce(
      new MeetingCreateError(
        409,
        'This meeting request is already being processed'
      )
    );
    const response = await POST(request('POST', invitationBody), params());
    expect(response.status).toBe(409);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.createProviderEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', GET],
    ['POST', POST],
  ])(
    'returns anonymous denial before admin access for %s',
    async (method, handler) => {
      mocks.resolveAuth.mockResolvedValue({
        ok: false,
        response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
      });
      const req = request(
        method,
        method === 'POST' ? { title: 'Ignored' } : undefined
      );
      const jsonSpy = vi.spyOn(req, 'json');

      const response = await handler(req, params());

      expect(response.status).toBe(401);
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
      expect(jsonSpy).not.toHaveBeenCalled();
    }
  );

  it('accepts only the Calendar and Tasks app-session audiences', async () => {
    mocks.resolveAuth.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    });

    await GET(request('GET'), params());

    expect(mocks.resolveAuth).toHaveBeenCalledWith(expect.any(Request), {
      allowAppSessionAuth: { targetApp: ['calendar', 'tasks'] },
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('denies a nonmember before permission and admin access', async () => {
    const rpc = vi.fn();
    mocks.resolveAuth.mockResolvedValue({
      ok: true,
      supabase: { rpc },
      user: { id: USER_ID },
    });
    mocks.membership.mockResolvedValue({ ok: false });

    const response = await GET(request('GET'), params());

    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', GET],
    ['POST', POST],
  ])(
    'denies a member without manage_calendar before downstream work for %s',
    async (method, handler) => {
      const rpc = vi.fn(async () => ({ data: false, error: null }));
      mocks.resolveAuth.mockResolvedValue({
        ok: true,
        supabase: { rpc },
        user: { id: USER_ID },
      });
      const req = request(
        method,
        method === 'POST' ? { title: 'Ignored' } : undefined
      );
      const jsonSpy = vi.spyOn(req, 'json');

      const response = await handler(req, params());

      expect(response.status).toBe(403);
      expect(rpc).toHaveBeenCalledWith('has_workspace_permission', {
        p_permission: 'manage_calendar',
        p_user_id: USER_ID,
        p_ws_id: WS_ID,
      });
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
      expect(jsonSpy).not.toHaveBeenCalled();
      expect(mocks.decryptEvents).not.toHaveBeenCalled();
      expect(mocks.createProviderEvent).not.toHaveBeenCalled();
    }
  );

  it('normalizes personal before membership and permission checks', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    const query = getQueryResult([]);
    const maybeSingle = vi.fn(async () => ({
      data: { id: WS_ID },
      error: null,
    }));
    const personalQuery: any = {
      eq: vi.fn(() => personalQuery),
      maybeSingle,
      select: vi.fn(() => personalQuery),
    };
    const from = vi.fn(() => personalQuery);
    mocks.resolveAuth.mockResolvedValue({
      ok: true,
      supabase: { from, rpc },
      user: { id: USER_ID },
    });
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn(() => query) });

    const response = await GET(request('GET'), params('personal'));

    expect(response.status).toBe(200);
    expect(from).toHaveBeenCalledWith('workspaces');
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(mocks.membership).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS_ID, userId: USER_ID })
    );
  });

  it('preserves authorized GET response data', async () => {
    const events = [{ id: 'event-1', title: 'Planning' }];
    const query = getQueryResult(events);
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn(() => query) });

    const response = await GET(request('GET'), params());

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ count: 1, data: events });
  });

  it('loads events beyond the database row cap for a full year', async () => {
    const events = Array.from({ length: 1003 }, (_, index) => ({
      id: `event-${String(index).padStart(4, '0')}`,
      title: `Event ${index}`,
      start_at: '2026-08-10T09:00:00.000Z',
    }));
    const query = getQueryResult(events);
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn(() => query) });
    const response = await GET(request('GET'), params());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 1003, data: events });
    expect(query.limit.mock.calls).toEqual([[1000], [1000]]);
    expect(query.or).toHaveBeenCalledWith(
      'start_at.gt."2026-08-10T09:00:00.000Z",and(start_at.eq."2026-08-10T09:00:00.000Z",id.gt."event-0999")'
    );
  });

  it('bounds full-history pages and advances past equal start times before deduplication', async () => {
    const events = Array.from({ length: 3 }, (_, index) => ({
      id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      start_at: '2026-08-10T09:00:00.000Z',
      title: `Event ${index}`,
    }));
    const query = getQueryResult(events);
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn(() => query) });
    mocks.deduplicateEvents.mockImplementation((rows) => rows.slice(0, 1));
    const url = new URL(request('GET').url);
    url.searchParams.set('start_at', '0001-01-01T00:00:00Z');
    url.searchParams.set('end_at', '9999-12-31T23:59:59Z');
    url.searchParams.set('page_size', '2');
    const first = await GET(new Request(url), params());
    const body = await first.json();
    expect(body).toEqual({
      data: [events[0]],
      count: 1,
      has_more: true,
      next_cursor: JSON.stringify({
        start_at: events[1]!.start_at,
        id: events[1]!.id,
      }),
    });
    expect(query.limit.mock.calls).toEqual([[200]]);
    url.searchParams.set('cursor', body.next_cursor);
    const second = await GET(new Request(url), params());
    expect(await second.json()).toEqual({
      data: [events[2]],
      count: 1,
      has_more: false,
      next_cursor: null,
    });
    expect(query.limit.mock.calls).toEqual([[200], [200]]);
  });

  it('rejects malformed or unbounded reads before querying event data', async () => {
    const query = getQueryResult();
    const from = vi.fn(() => query);
    mocks.createAdminClient.mockResolvedValue({ from });
    for (const extra of [
      { start_at: 'invalid' },
      { end_at: '9999-12-31T23:59:59Z' },
      { page_size: '501' },
      { page_size: '2', cursor: '{}' },
    ]) {
      const url = new URL(request('GET').url);
      for (const [key, value] of Object.entries(extra))
        url.searchParams.set(key, value);
      expect((await GET(new Request(url), params())).status).toBe(400);
    }
    expect(from).not.toHaveBeenCalled();
  });

  it('preserves authorized POST response and writes only after authorization', async () => {
    const stored = { id: 'event-1', title: 'Planning' };
    const query = insertQueryResult(stored);
    const from = vi.fn(() => query);
    mocks.createAdminClient.mockResolvedValue({ from });

    const response = await POST(
      request('POST', {
        title: 'Planning',
        start_at: '2026-08-10T09:00:00.000Z',
        end_at: '2026-08-10T10:00:00.000Z',
      }),
      params()
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(
      expect.objectContaining({ id: 'event-1', title: 'Planning' })
    );
    expect(query.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        ws_id: WS_ID,
        title: 'Planning',
        color: 'BLUE',
      })
    );
  });
});
