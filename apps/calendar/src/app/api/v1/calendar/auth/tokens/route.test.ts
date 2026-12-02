import { describe, expect, it, vi } from 'vitest';

const { resolveSessionAuthContext, verifyWorkspaceMembershipType } = vi.hoisted(
  () => ({
    resolveSessionAuthContext: vi.fn(),
    verifyWorkspaceMembershipType: vi.fn(),
  })
);
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext }));
vi.mock('@/lib/workspace-helper', () => ({ normalizeWorkspaceId: vi.fn() }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType,
}));

import { DELETE, GET } from './route';

describe('Calendar account metadata', () => {
  it.each([
    ['GET', GET],
    ['DELETE', DELETE],
  ] as const)(
    'keeps denied %s requests out of caches',
    async (method, handler) => {
      const eq = vi.fn();
      const query = { eq: vi.fn(() => ({ eq })) };
      const from = vi.fn(() => ({ select: () => query }));
      verifyWorkspaceMembershipType.mockResolvedValue({ ok: false });
      resolveSessionAuthContext.mockResolvedValue({
        ok: true,
        supabase: { from },
        user: { id: 'actor-fixture' },
      });

      const response = await handler(
        new Request(
          'https://calendar.tuturuuu.com/api/v1/calendar/auth/tokens?wsId=fixture',
          { method }
        )
      );

      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(eq).not.toHaveBeenCalled();
    }
  );

  it.each([
    { data: { id: 'account-fixture' }, error: null },
    { data: null, error: null },
    { data: null, error: { code: 'PGRST116' } },
  ])(
    'keeps each successful account metadata response out of caches',
    async (row) => {
      const single = vi.fn().mockResolvedValue(row);
      const eq = vi.fn(() => ({ single }));
      const from = vi.fn(() => ({ select: () => ({ eq }) }));
      resolveSessionAuthContext.mockResolvedValue({
        ok: true,
        supabase: { from },
        user: { id: 'actor-fixture' },
      });

      const response = await GET(
        new Request('https://calendar.tuturuuu.com/api/v1/calendar/auth/tokens')
      );

      expect(eq).toHaveBeenCalledWith('user_id', 'actor-fixture');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toEqual({ tokens: row.data });
    }
  );
});
