import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authRefusal: vi.fn(),
  mfa: vi.fn(),
  permissions: vi.fn(),
  write: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: unknown,
        params: unknown
      ) => unknown
    ) =>
    async (request: NextRequest, route?: { params: Promise<unknown> }) =>
      mocks.authRefusal() ??
      handler(
        request,
        { user: { id: '8ea00000-0000-4000-8000-000000000001' } },
        await route?.params
      ),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/required-mfa-request', () => ({
  checkRequiredAccountMfa: mocks.mfa,
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  writeMeetEventRoom: mocks.write,
}));
vi.mock('server-only', () => ({}));

import { DELETE, PATCH } from './[slug]/route';
import { POST } from './route';

const endpoint = 'https://tuturuuu.com/api/v1/admin/meet/event-rooms';
const slug = 'edufest-2026-workshop-4';
const wsId = '8ea00000-0000-4000-8000-000000000003';
const payload = {
  title: 'EduFest 2026 — Workshop 4',
  hostIds: ['8ea00000-0000-4000-8000-000000000002'],
  slug,
  wsId,
  shortSlug: 'edufest-meet',
};
const routeContext = { params: Promise.resolve({ slug }) };

function request(
  method: 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
  origin = 'https://tuturuuu.com',
  query = ''
) {
  return new NextRequest(
    `${endpoint}${method === 'POST' ? '' : `/${slug}`}${query}`,
    {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  mocks.mfa.mockResolvedValue({ status: 'allowed' });
  mocks.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: (permission: string) =>
      permission === 'manage_workspace_roles',
  });
});
describe('event room administration', () => {
  it.each([
    [401, 'Unauthorized', 'unauthorized'],
    [413, 'Payload Too Large', 'payload_too_large'],
    [429, 'Too Many Requests', 'rate_limited'],
  ] as const)(
    'normalizes a shared %i refusal and preserves its headers',
    async (status, sharedError, error) => {
      mocks.authRefusal.mockReturnValue(
        NextResponse.json(
          { error: sharedError },
          {
            status,
            headers: status === 429 ? { 'Retry-After': '23' } : undefined,
          }
        )
      );
      vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', '');
      const response = await POST(
        request('POST', payload, 'https://example.com')
      );
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('retry-after')).toBe(
        status === 429 ? '23' : null
      );
      expect(mocks.permissions).not.toHaveBeenCalled();
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );

  it('refuses non-admin create, update and delete before a database write', async () => {
    const responses = await Promise.all([
      POST(request('POST', payload)),
      PATCH(request('PATCH', { enabled: false }), routeContext),
      DELETE(request('DELETE'), routeContext),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([403, 403, 403]);
    expect(mocks.mfa).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('derives Retry-After from the limiter reset timestamp', async () => {
    const now = 1_800_000_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now * 1000);
    try {
      mocks.authRefusal.mockReturnValue(
        NextResponse.json(
          { error: 'Too Many Requests' },
          {
            status: 429,
            headers: { 'X-RateLimit-Reset': String(now + 19) },
          }
        )
      );
      const response = await POST(request('POST', payload));
      expect(await response.json()).toEqual({ error: 'rate_limited' });
      expect(response.headers.get('Retry-After')).toBe('19');
      expect(response.headers.get('X-RateLimit-Reset')).toBe(String(now + 19));
    } finally {
      clock.mockRestore();
    }
  });

  it('requires a trusted browser origin', async () => {
    const response = await POST(
      request('POST', payload, 'https://example.com')
    );
    expect(await response.json()).toEqual({ error: 'csrf_rejected' });
    expect(mocks.permissions).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('rejects an oversized JSON stream without a content-length header', async () => {
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => true,
    });
    const response = await POST(
      request('POST', { ...payload, title: 'a'.repeat(8192) })
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'payload_too_large' });
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('requires MFA before checking the flag or room state', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', '');
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => true,
    });
    mocks.mfa.mockResolvedValue({ status: 'required' });
    const response = await PATCH(
      request('PATCH', { enabled: true }),
      routeContext
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'mfa_required' });
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('requires a valid workspace UUID on create and fixes ownership at creation', async () => {
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => true,
    });
    const responses = await Promise.all([
      POST(request('POST', { ...payload, wsId: undefined })),
      POST(request('POST', { ...payload, wsId: 'example' })),
      PATCH(request('PATCH', { wsId }), routeContext),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([400, 400, 400]);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('includes the owning workspace in the created room response', async () => {
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => true,
    });
    mocks.write.mockResolvedValue({ room: { ws_id: wsId, slug } });
    const response = await POST(request('POST', payload));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ room: { wsId } });
  });

  it('blocks event provisioning with the global flag off and permits dry runs', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', '');
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => true,
    });
    const blocked = await POST(request('POST', payload));
    expect(await blocked.json()).toEqual({ error: 'feature_disabled' });
    expect(mocks.write).not.toHaveBeenCalled();
    mocks.write.mockResolvedValue({ dryRun: true });
    const preview = await POST(
      request('POST', payload, 'https://tuturuuu.com', '?dryRun=1')
    );
    expect(await preview.json()).toEqual({ dryRun: true });
    expect(mocks.write).toHaveBeenCalledWith(
      expect.objectContaining({
        p_adopt: false,
        p_dry_run: true,
        p_fields: expect.objectContaining({
          short_slug: 'edufest-meet',
          ws_id: wsId,
        }),
      })
    );
  });
});
