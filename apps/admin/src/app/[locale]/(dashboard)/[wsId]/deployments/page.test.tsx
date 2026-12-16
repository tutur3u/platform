// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  candidates: vi.fn(),
  grants: vi.fn(),
  pins: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => ({ id: 'auditor-1' }),
}));
vi.mock('@/lib/admin-access/store', () => ({
  loadActiveAdminAccessGrants: mocks.grants,
  recordAdminAccessEvent: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/infrastructure-admin-access', () => ({
  authorizeInfrastructureAdminRequest: async (permission: string) =>
    mocks.permissions.has(permission)
      ? { ok: true, user: { id: 'staff' } }
      : { ok: false, response: new Response(null, { status: 403 }) },
}));
vi.mock('@/lib/infrastructure/release-candidates.server', () => ({
  getReleaseCandidates: mocks.candidates,
}));
vi.mock('@/lib/infrastructure/release-pin-bundle.server', () => ({
  getReleasePinBundles: mocks.pins,
}));
vi.mock('./deployment-feed', () => ({
  DeploymentFeed: () => <div data-testid="feed" />,
}));
vi.mock('./deployments-client', () => ({
  DeploymentsClient: ({ canOperate }: { canOperate: boolean }) => (
    <div data-testid="lanes" data-can-operate={String(canOperate)} />
  ),
}));
vi.mock('./release-candidates-panel', () => ({
  ReleaseCandidatesPanel: () => <div data-testid="candidates" />,
}));

import Page from './page';

describe('deployments page access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permissions = new Set();
    mocks.candidates.mockResolvedValue({ available: true, candidates: [] });
    mocks.pins.mockResolvedValue({});
    mocks.grants.mockResolvedValue([]);
  });

  it('shows a deployments grantee the feed alone, without release data', async () => {
    mocks.grants.mockResolvedValue([
      {
        canWrite: false,
        email: 'auditor@example.com',
        expiresAt: null,
        id: 'grant-1',
        revokedAt: null,
        role: 'auditor',
        sections: ['deployments'],
      },
    ]);
    render(await Page());
    expect(screen.getByTestId('feed')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByTestId('lanes')).toBeNull();
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.pins).not.toHaveBeenCalled();
  });

  it('answers not found to a non-admin before reading any release data', async () => {
    await expect(Page()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.notFound).toHaveBeenCalledOnce();
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.pins).not.toHaveBeenCalled();
  });

  it('shows the read-only feed first to an infrastructure viewer', async () => {
    mocks.permissions = new Set(['view_infrastructure']);
    render(await Page());
    expect(
      screen.getByRole('heading', { level: 1, name: 'title' })
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'tabs.all' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('feed')).toBeInTheDocument();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('passes operator rights only to the lanes tab', async () => {
    mocks.permissions = new Set([
      'view_infrastructure',
      'manage_workspace_roles',
    ]);
    render(await Page());
    expect(screen.getByRole('tab', { name: 'tabs.lanes' })).toBeVisible();
    expect(mocks.pins).toHaveBeenCalledWith(
      expect.objectContaining({ actor: 'staff', operator: true })
    );
  });
});
