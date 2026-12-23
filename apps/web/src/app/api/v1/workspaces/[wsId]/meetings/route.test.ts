vi.mock('server-only', () => ({}));

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tier: vi.fn(),
  adminFrom: vi.fn(),
  adminRpc: vi.fn(),
  auth: vi.fn(),
  encryptEvent: vi.fn(),
  from: vi.fn(),
  getWorkspaceKeyForWrite: vi.fn(),
  identity: vi.fn(),
  insert: vi.fn(),
  membership: vi.fn(),
  normalize: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@tuturuuu/utils/meet-duration', () => ({
  getHostMeetingTier: mocks.tier,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: mocks.identity } },
    from: mocks.adminFrom,
    rpc: mocks.adminRpc,
  }),
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  WorkspaceNotFoundError: class WorkspaceNotFoundError extends Error {},
  normalizeWorkspaceId: mocks.normalize,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  encryptEventForStorage: mocks.encryptEvent,
  getWorkspaceKeyForWrite: mocks.getWorkspaceKeyForWrite,
}));
vi.mock('@/lib/calendar-app-url', () => ({
  getCalendarAppOrigin: () => 'https://calendar.tuturuuu.com',
}));
vi.mock('@/lib/meet-app-url', () => ({
  getMeetAppOrigin: () => 'https://meet.tuturuuu.com',
}));

import { buildJoinUrl } from '@tuturuuu/meet-core/features/call/lib/room-code';
import { POST } from './route';

const params = { params: Promise.resolve({ wsId: 'personal' }) };

function request(body?: Record<string, unknown>) {
  return new NextRequest(
    'https://example.test/api/v1/workspaces/personal/meetings',
    {
      method: 'POST',
      body: JSON.stringify(
        body ?? {
          name: 'Test',
          time: '2026-09-06T10:00:00Z',
          creator_id: 'forged',
        }
      ),
    }
  );
}

function authenticatedContext(...args: [email?: string]) {
  const email = args.length === 0 ? 'host@tuturuuu.com' : args[0];
  return {
    ok: true,
    user: {
      id: 'actor',
      email,
      user_metadata: { email: 'spoof@tuturuuu.com' },
    },
    supabase: { from: mocks.from, rpc: mocks.rpc },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tier.mockResolvedValue('FREE');
  mocks.identity.mockResolvedValue({
    data: {
      user: {
        email: 'host@tuturuuu.com',
        email_confirmed_at: '2026-01-01',
        identities: [{ provider: 'email', identity_data: {} }],
      },
    },
    error: null,
  });
  mocks.normalize.mockResolvedValue('workspace-id');
  mocks.membership.mockResolvedValue({ ok: true });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.getWorkspaceKeyForWrite.mockResolvedValue(null);
  mocks.encryptEvent.mockImplementation(async (_wsId, fields) => ({
    ...fields,
    is_encrypted: false,
  }));
  mocks.from.mockReturnValue({ insert: mocks.insert });
  mocks.adminFrom.mockReturnValue({ insert: mocks.insert });
  mocks.insert.mockReturnValue({
    select: () => ({
      single: async () => ({ data: { id: 'meeting-id' }, error: null }),
    }),
  });
  mocks.adminRpc.mockResolvedValue({
    data: {
      meeting: {
        id: 'meeting-id',
        creator: { display_name: 'Host' },
      },
      calendar_event: {
        id: 'calendar-event-id',
        start_at: '2026-09-06T10:00:00Z',
        end_at: '2026-09-06T11:00:00Z',
      },
    },
    error: null,
  });
});

describe('meeting creation authorization', () => {
  it.each([
    'external@gmail.com',
    'host@tuturuuu.com.attacker.test',
    'Host@TUTURUUU.COM',
    undefined,
  ])('denies %s before accessing database', async (email) => {
    mocks.auth.mockResolvedValue(authenticatedContext(email));
    mocks.identity.mockResolvedValue({
      data: {
        user: {
          email,
          email_confirmed_at: '2026-01-01',
          identities: [{ provider: 'email', identity_data: {} }],
        },
      },
      error: null,
    });
    const response = await POST(request(), params);
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('MEET_CREATION_RESTRICTED');
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('allows an authenticated company account and stamps its actor', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    expect((await POST(request(), params)).status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ creator_id: 'actor', ws_id: 'workspace-id' })
    );
  });

  it('stores a name with hidden characters stripped and spaces collapsed', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    const response = await POST(
      request({
        name: ' Weekly\u200B\u202E\n  sync ',
        time: '2026-09-06T10:00:00Z',
      }),
      params
    );
    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Weekly sync' })
    );
  });

  it('rejects raw input over 2048 characters before it is processed', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    const response = await POST(
      request({ name: 'a'.repeat(2049), time: '2026-09-06T10:00:00Z' }),
      params
    );
    expect(response.status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('rejects a name that is only variation selectors', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    const response = await POST(
      request({
        name: String.fromCodePoint(0xfe0f, 0xfe0e),
        time: '2026-09-06T10:00:00Z',
      }),
      params
    );
    expect(response.status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('rejects a name that is only hidden characters', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    const response = await POST(
      request({ name: '\u200B\u200D\n', time: '2026-09-06T10:00:00Z' }),
      params
    );
    expect(response.status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('still requires workspace membership for company accounts', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    mocks.membership.mockResolvedValue({ ok: false });
    expect((await POST(request(), params)).status).toBe(403);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('preserves unauthenticated rejection', async () => {
    mocks.auth.mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 401 }),
    });
    expect((await POST(request(), params)).status).toBe(401);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

describe('meeting creation input validation', () => {
  it.each([
    '{',
    'null',
    '[]',
    '{"name":123,"time":"bad"}',
    '{"name":"Meeting","time":"bad"}',
  ])('rejects invalid body %s without inserting', async (body) => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    const response = await POST(
      new NextRequest('https://example.test', { method: 'POST', body }),
      params
    );
    expect(response.status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

describe('authoritative creator identity', () => {
  it.each([
    { email: 'external@example.test', email_confirmed_at: '2026-01-01' },
    { email: 'host@tuturuuu.com', email_confirmed_at: null },
  ])('rejects a forged or unconfirmed company session claim', async (user) => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    mocks.identity.mockResolvedValue({ data: { user }, error: null });
    expect((await POST(request(), params)).status).toBe(403);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('fails closed when current identity cannot be verified', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    mocks.identity.mockResolvedValue({
      data: { user: null },
      error: new Error('Unavailable'),
    });
    expect((await POST(request(), params)).status).toBe(503);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

describe('Calendar scheduling', () => {
  it('creates a linked Calendar event for a scheduled meeting', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());

    const response = await POST(
      request({
        name: 'Design review',
        time: '2026-09-06T10:00:00Z',
        schedule: { endTime: '2026-09-06T11:00:00Z' },
      }),
      params
    );

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_ws_id: 'workspace-id',
      p_user_id: 'actor',
      p_permission: 'manage_calendar',
    });
    expect(mocks.adminRpc).toHaveBeenCalledWith(
      'create_scheduled_workspace_meeting',
      expect.objectContaining({
        p_start_at: '2026-09-06T10:00:00Z',
        p_end_at: '2026-09-06T11:00:00Z',
      })
    );
    // One canonical room link: the location and the metadata, never twice.
    const rpcArgs = mocks.adminRpc.mock.calls[0]?.[1];
    const roomUrl = buildJoinUrl(
      'https://meet.tuturuuu.com',
      rpcArgs.p_meeting_id
    );
    expect(roomUrl).toMatch(/\/r\/[0-9a-z]{9}-[0-9a-z]{9}-[0-9a-z]{8}$/u);
    expect(rpcArgs.p_meeting_url).toBe(roomUrl);
    expect(rpcArgs.p_encrypted_location).toBe(roomUrl);
    expect(rpcArgs.p_encrypted_description).toBe('');
    expect(await response.json()).toEqual(
      expect.objectContaining({
        meeting: expect.objectContaining({
          creator: { display_name: 'Host' },
        }),
        calendarEvent: expect.objectContaining({
          id: 'calendar-event-id',
          url: expect.stringContaining('eventId=calendar-event-id'),
        }),
      })
    );
  });

  it('requires Calendar permission before inserting either record', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    mocks.rpc.mockResolvedValue({ data: false, error: null });

    const response = await POST(
      request({
        name: 'Design review',
        time: '2026-09-06T10:00:00Z',
        schedule: { endTime: '2026-09-06T11:00:00Z' },
      }),
      params
    );

    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('CALENDAR_PERMISSION_REQUIRED');
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it('rejects a schedule whose end is not after its start', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());

    const response = await POST(
      request({
        name: 'Design review',
        time: '2026-09-06T10:00:00Z',
        schedule: { endTime: '2026-09-06T09:00:00Z' },
      }),
      params
    );

    expect(response.status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('returns 500 without a partial meeting when the atomic RPC fails', async () => {
    mocks.auth.mockResolvedValue(authenticatedContext());
    mocks.adminRpc.mockResolvedValue({
      data: null,
      error: new Error('calendar insert failed'),
    });

    const response = await POST(
      request({
        name: 'Design review',
        time: '2026-09-06T10:00:00Z',
        schedule: { endTime: '2026-09-06T11:00:00Z' },
      }),
      params
    );

    expect(response.status).toBe(500);
    expect(mocks.adminRpc).toHaveBeenCalledOnce();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// Paid external hosting is gated by an explicit flag since 5d93023e.
it('keeps paid external hosting closed while the paid-tier flag is unset', async () => {
  vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', '');
  mocks.auth.mockResolvedValue(authenticatedContext('paid@example.test'));
  mocks.identity.mockResolvedValue({
    data: {
      user: { email: 'paid@example.test', email_confirmed_at: '2026-01-01' },
    },
    error: null,
  });
  mocks.tier.mockResolvedValue('PLUS');
  expect((await POST(request(), params)).status).toBe(403);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it.each(['PLUS', 'PRO', 'ENTERPRISE'])(
  'allows a verified external %s host using current identity',
  async (tier) => {
    vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', 'true');
    mocks.auth.mockResolvedValue(authenticatedContext('stale@example.test'));
    mocks.identity.mockResolvedValue({
      data: {
        user: { email: 'paid@example.test', email_confirmed_at: '2026-01-01' },
      },
      error: null,
    });
    mocks.tier.mockResolvedValue(tier);
    expect((await POST(request(), params)).status).toBe(200);
    expect(mocks.tier).toHaveBeenCalledWith('actor');
    expect(mocks.adminFrom).toHaveBeenCalledWith('workspace_meetings');
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ creator_id: 'actor' })
    );
  }
);
it('does not bypass workspace membership for paid hosts', async () => {
  vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', 'true');
  mocks.auth.mockResolvedValue(authenticatedContext('paid@example.test'));
  mocks.identity.mockResolvedValue({
    data: {
      user: { email: 'paid@example.test', email_confirmed_at: '2026-01-01' },
    },
    error: null,
  });
  mocks.tier.mockResolvedValue('PLUS');
  mocks.membership.mockResolvedValue({ ok: false });
  expect((await POST(request(), params)).status).toBe(403);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it('fails closed with retryable status when paid entitlement is unavailable', async () => {
  vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', 'true');
  mocks.auth.mockResolvedValue(authenticatedContext('paid@example.test'));
  mocks.identity.mockResolvedValue({
    data: {
      user: { email: 'paid@example.test', email_confirmed_at: '2026-01-01' },
    },
    error: null,
  });
  mocks.tier.mockRejectedValueOnce(new Error('Unavailable'));
  expect((await POST(request(), params)).status).toBe(503);
  expect(mocks.insert).not.toHaveBeenCalled();
});
