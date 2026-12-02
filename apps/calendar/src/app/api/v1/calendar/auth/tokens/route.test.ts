import { describe, expect, it, vi } from 'vitest';

const { resolveSessionAuthContext } = vi.hoisted(() => ({
  resolveSessionAuthContext: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext }));
vi.mock('@/lib/workspace-helper', () => ({ normalizeWorkspaceId: vi.fn() }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(),
}));

import { GET } from './route';

describe('Calendar account metadata', () => {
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
