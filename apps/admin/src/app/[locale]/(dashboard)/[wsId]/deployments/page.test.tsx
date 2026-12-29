// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  candidates: vi.fn(),
  initial: vi.fn(),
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
vi.mock('@/lib/deployments-feed/feed.server', () => ({
  getInitialFeed: mocks.initial,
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
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace.split('.').slice(1).join('.')}.${key}`,
}));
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
vi.mock('./timeline/deployment-timeline', () => ({
  DeploymentTimeline: () => <div data-testid="timeline" />,
}));
vi.mock('./schedules/release-schedules', () => ({
  ReleaseSchedules: () => <div data-testid="schedules" />,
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

const renderPage = async (searchParams = '') =>
  render(
    <NuqsTestingAdapter searchParams={searchParams}>
      {await Page({
        searchParams: Promise.resolve(
          Object.fromEntries(new URLSearchParams(searchParams))
        ),
      })}
    </NuqsTestingAdapter>
  );

describe('deployments page access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permissions = new Set();
    mocks.candidates.mockResolvedValue({ available: true, candidates: [] });
    mocks.pins.mockResolvedValue({});
    mocks.grants.mockResolvedValue([]);
  });

  it('shows a deployments grantee the feed and timeline, without release data', async () => {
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
    await renderPage();
    expect(screen.getByTestId('feed')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'tabs.timeline' })).toBeVisible();
    expect(mocks.initial).toHaveBeenCalledWith('auditor-1');
    expect(screen.queryByRole('tab', { name: 'tabs.lanes' })).toBeNull();
    expect(screen.queryByTestId('lanes')).toBeNull();
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.pins).not.toHaveBeenCalled();
  });

  it('stops serving the saved preview once a grantee loses access', async () => {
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
    await renderPage();
    expect(mocks.initial).toHaveBeenCalledExactlyOnceWith('auditor-1');
    mocks.grants.mockResolvedValue([]);
    await expect(Page()).rejects.toMatchObject({ message: 'NEXT_NOT_FOUND' });
    expect(mocks.initial).toHaveBeenCalledOnce();
  });

  it('answers not found to a non-admin before reading any release data', async () => {
    await expect(Page()).rejects.toMatchObject({ message: 'NEXT_NOT_FOUND' });
    expect(mocks.notFound).toHaveBeenCalledOnce();
    expect(mocks.initial).not.toHaveBeenCalled();
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.pins).not.toHaveBeenCalled();
  });

  it('shows the read-only feed first to an infrastructure viewer', async () => {
    mocks.permissions = new Set(['view_infrastructure']);
    await renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: 'title' })
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'tabs.all' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('feed')).toBeInTheDocument();
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.initial).toHaveBeenCalledWith('staff');
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.pins).not.toHaveBeenCalled();
  });

  it('opens the timeline from its link for grantees and viewers', async () => {
    mocks.permissions = new Set(['view_infrastructure']);
    await renderPage('?view=timeline');
    expect(mocks.initial).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'tabs.timeline' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('timeline')).toBeInTheDocument();
    expect(screen.queryByTestId('feed')).toBeNull();
    expect(mocks.candidates).not.toHaveBeenCalled();
    expect(mocks.pins).not.toHaveBeenCalled();
  });

  it('keeps a grantee off the lanes view even from its link', async () => {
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
    await renderPage('?view=lanes');
    expect(screen.queryByTestId('lanes')).toBeNull();
    expect(screen.getByTestId('feed')).toBeInTheDocument();
  });

  it('keeps scheduled releases for infrastructure viewers', async () => {
    mocks.permissions = new Set(['view_infrastructure']);
    const viewer = await renderPage('?view=schedules');
    expect(screen.getByTestId('schedules')).toBeInTheDocument();
    viewer.unmount();
    mocks.permissions = new Set();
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
    await renderPage('?view=schedules');
    expect(screen.queryByRole('tab', { name: 'tabs.schedules' })).toBeNull();
    expect(screen.queryByTestId('schedules')).toBeNull();
    expect(screen.getByTestId('feed')).toBeInTheDocument();
  });

  it('passes operator rights only to the lanes tab', async () => {
    mocks.permissions = new Set([
      'view_infrastructure',
      'manage_workspace_roles',
    ]);
    await renderPage('?view=lanes');
    expect(screen.getByRole('tab', { name: 'tabs.lanes' })).toBeVisible();
    expect(mocks.pins).toHaveBeenCalledWith(
      expect.objectContaining({ actor: 'staff', operator: true })
    );
  });
});
