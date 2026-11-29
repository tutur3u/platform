import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE } from './[linkId]/route';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  admin: vi.fn(),
  membership: vi.fn(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.auth,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: mocks.membership,
}));

const origin = 'https://tuturuuu.com';
const endpoint = origin + '/api/v1/shortener/links';
const id = '12345678-1234-4234-8234-123456789abc';
const actor = {
  id: 'staff-id',
  email: 'staff@tuturuuu.com',
  email_confirmed_at: '2026-11-29T00:00:00Z',
  identities: [{ provider: 'email' }],
};
const link = { id, slug: 'docs', link: 'https://example.com/docs' };
const params = { params: Promise.resolve({ linkId: id }) };

function createRequest(body: unknown, requestOrigin = origin) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { origin: requestOrigin },
    body: JSON.stringify(body),
  });
}

function deleteRequest() {
  return new Request(endpoint + '/' + id, {
    method: 'DELETE',
    headers: { origin },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: actor });
  mocks.membership.mockResolvedValue({ ok: true });
});

describe('staff Shortener manager', () => {
  it.each([
    [null, 401],
    [{ ...actor, email: 'staff@example.com' }, 403],
    [{ ...actor, email_confirmed_at: null }, 403],
  ])(
    'rejects an ineligible session for every operation',
    async (user, status) => {
      mocks.auth.mockResolvedValue({ user });
      expect((await GET(new Request(endpoint))).status).toBe(status);
      expect((await POST(createRequest({ url: link.link }))).status).toBe(
        status
      );
      expect((await DELETE(deleteRequest(), params)).status).toBe(status);
      expect(mocks.admin).not.toHaveBeenCalled();
    }
  );

  it('requires root workspace membership and same-origin writes', async () => {
    mocks.membership.mockResolvedValue({ ok: false });
    expect((await GET(new Request(endpoint))).status).toBe(403);
    expect(
      (await POST(createRequest({ url: link.link }, 'https://example.com')))
        .status
    ).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('lists only the actor’s root workspace links outside Meet', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [link] }),
    };
    mocks.admin.mockResolvedValue({ from: vi.fn().mockReturnValue(query) });
    const response = await GET(new Request(endpoint));
    expect(await response.json()).toEqual({ links: [link], nextCursor: null });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(query.eq.mock.calls).toEqual([
      ['ws_id', ROOT_WORKSPACE_ID],
      ['creator_id', actor.id],
    ]);
    expect(query.is).toHaveBeenCalledWith('meet_meeting_id', null);
    expect(query.select.mock.calls[0]?.[0]).not.toContain('password_hash');
  });

  it('bounds pagination and returns the last included ID as the cursor', async () => {
    const cursor = '12345678-1234-4234-8234-123456789000';
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...link,
      id:
        '12345678-1234-4234-8234-123456789' +
        (index + 1).toString().padStart(3, '0'),
    }));
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      gt: vi.fn().mockResolvedValue({ data: rows }),
    };
    mocks.admin.mockResolvedValue({ from: vi.fn().mockReturnValue(query) });
    const response = await GET(new Request(endpoint + '?after=' + cursor));
    expect(await response.json()).toEqual({
      links: rows.slice(0, 50),
      nextCursor: rows[49]?.id,
    });
    expect(query.gt).toHaveBeenCalledWith('id', cursor);
    expect(query.limit).toHaveBeenCalledWith(51);
    expect((await GET(new Request(endpoint + '?after=invalid'))).status).toBe(
      400
    );
  });

  it('creates a scoped link and reports a custom slug collision', async () => {
    const single = vi
      .fn()
      .mockResolvedValueOnce({ data: link })
      .mockResolvedValueOnce({ error: { code: '23505' } });
    const insert = vi.fn().mockReturnValue({ select: () => ({ single }) });
    mocks.admin.mockResolvedValue({ from: () => ({ insert }) });
    const response = await POST(
      createRequest({ url: link.link, customSlug: link.slug })
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(link);
    expect(insert).toHaveBeenCalledWith({
      creator_id: actor.id,
      ws_id: ROOT_WORKSPACE_ID,
      slug: link.slug,
      link: link.link,
      domain: 'example.com',
    });
    const collision = await POST(
      createRequest({ url: link.link, customSlug: link.slug })
    );
    expect(collision.status).toBe(409);
    expect(await collision.json()).toEqual({ error: 'slug_taken' });
    expect(
      (await POST(createRequest({ url: 'javascript:alert(1)' }))).status
    ).toBe(400);
  });

  it('deletes within the same scope and hides missing or foreign IDs', async () => {
    const query = {
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi
        .fn()
        .mockResolvedValueOnce({ data: { id } })
        .mockResolvedValueOnce({ data: null }),
    };
    mocks.admin.mockResolvedValue({ from: () => query });
    expect((await DELETE(deleteRequest(), params)).status).toBe(204);
    expect((await DELETE(deleteRequest(), params)).status).toBe(404);
    expect(query.eq.mock.calls.slice(0, 3)).toEqual([
      ['id', id],
      ['ws_id', ROOT_WORKSPACE_ID],
      ['creator_id', actor.id],
    ]);
    expect(query.is).toHaveBeenCalledWith('meet_meeting_id', null);
  });
});
