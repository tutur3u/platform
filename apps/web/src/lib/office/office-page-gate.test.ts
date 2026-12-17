// @vitest-environment node

import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guardOfficePage } from './office-page-gate';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(),
}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/workspace-helper')
  >()),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

describe('Office page proxy gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveAuthenticatedSessionUser).mockResolvedValue({
      user: { id: 'user' },
    } as Awaited<ReturnType<typeof resolveAuthenticatedSessionUser>>);
    vi.mocked(normalizeWorkspaceId).mockResolvedValue('workspace');
  });

  it('returns a localized, non-cacheable 404 to a nonmember opening Sheets', async () => {
    vi.mocked(verifyWorkspaceMembershipType).mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });
    const next = NextResponse.next();
    next.cookies.set('session', 'refreshed');

    const response = await guardOfficePage(
      new NextRequest('https://example.test/vi/workspace/office/sheets/new'),
      next
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-type')).toBe(
      'text/html; charset=utf-8'
    );
    expect(response.headers.has('x-middleware-next')).toBe(false);
    expect(response.headers.get('set-cookie')).toContain('session=refreshed');
    expect(await response.text()).toContain('Không tìm thấy trang này');
  });

  it('denies nonmembers with a bodyless HEAD response', async () => {
    vi.mocked(verifyWorkspaceMembershipType).mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    const response = await guardOfficePage(
      new NextRequest('https://example.test/en/workspace/office/slides', {
        method: 'HEAD',
      }),
      NextResponse.next()
    );

    expect(response.status).toBe(404);
    expect(response.body).toBeNull();
    expect(getFeatureFlag).not.toHaveBeenCalled();
  });

  it.each(['slides', 'sheets'])(
    'passes %s through for members of a workspace with no Office flags',
    async (editor) => {
      vi.mocked(verifyWorkspaceMembershipType).mockResolvedValue({
        ok: true,
        membershipType: 'MEMBER',
      });
      vi.mocked(getFeatureFlag).mockResolvedValue(false);
      const next = NextResponse.next();

      const response = await guardOfficePage(
        new NextRequest(`https://example.test/en/workspace/office/${editor}`),
        next
      );

      expect(response).toBe(next);
      expect(getFeatureFlag).not.toHaveBeenCalled();
    }
  );
});
