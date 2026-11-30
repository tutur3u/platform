// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoadmapAdminView } from '@/lib/roadmap-admin/roadmap-admin';

const mocks = vi.hoisted(() => ({
  authorized: true,
  enforce: vi.fn(),
  getRoadmapAdminView: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations:
    async () => (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key,
}));
vi.mock('../enforce-infrastructure-root', () => ({
  enforceInfrastructureRootWorkspace: mocks.enforce,
}));
vi.mock('@/lib/infrastructure-admin-access', () => ({
  authorizeInfrastructureAdminRequest: async () =>
    mocks.authorized
      ? { ok: true, user: { id: 'staff' } }
      : { ok: false, response: new Response(null, { status: 403 }) },
}));
vi.mock('@/lib/roadmap-admin/roadmap-admin.server', () => ({
  getRoadmapAdminView: mocks.getRoadmapAdminView,
}));

const counts = {
  live: 1,
  waiting_for_prod_sync: 1,
  waiting_for_merge: 0,
  in_progress: 0,
  planned: 0,
};

const view: RoadmapAdminView = {
  facts: 'unavailable',
  factsReason: 'no_token',
  totals: counts,
  total: 2,
  attention: 1,
  blocked: 1,
  shippedLast7Days: 2,
  tracks: [
    {
      id: 'drive',
      name: 'Drive',
      counts,
      total: 2,
      rows: [
        {
          id: 'held',
          title: 'Held item',
          titleVi: null,
          trackId: 'drive',
          trackName: 'Drive',
          milestoneTitle: 'Uploads',
          status: 'waiting_for_prod_sync',
          shippedAt: '2026-11-29T00:00:00Z',
          prs: [],
          commits: [],
          app: 'drive',
          project: null,
          blocker: {
            kind: 'deploy_path',
            path: { category: 'hold', reason: 'hostname_cutover' },
          },
        },
        {
          id: 'shipped',
          title: 'Shipped item',
          titleVi: null,
          trackId: 'drive',
          trackName: 'Drive',
          milestoneTitle: 'Uploads',
          status: 'live',
          shippedAt: '2026-11-28T00:00:00Z',
          prs: [],
          commits: [],
          app: 'drive',
          project: null,
          blocker: null,
        },
      ],
    },
  ],
};

async function loadPage(wsId = 'internal', status?: string) {
  const { default: Page } = await import('./page');
  return Page({
    params: Promise.resolve({ wsId }),
    searchParams: Promise.resolve(status ? { status } : {}),
  });
}

describe('staff roadmap page access', () => {
  beforeEach(() => {
    mocks.authorized = true;
    mocks.enforce.mockReset();
    mocks.notFound.mockClear();
    mocks.getRoadmapAdminView.mockReset().mockResolvedValue({
      generatedAt: '2026-11-30T12:00:00.000Z',
      view,
    });
  });

  it('is not found for viewers without view_infrastructure', async () => {
    mocks.authorized = false;
    await expect(loadPage()).rejects.toHaveProperty(
      'message',
      'NEXT_NOT_FOUND'
    );
    expect(mocks.getRoadmapAdminView).not.toHaveBeenCalled();
  });

  it('enforces the root workspace before loading any data', async () => {
    mocks.enforce.mockImplementation(async () => {
      throw new Error('NEXT_NOT_FOUND');
    });
    await expect(loadPage('some-team')).rejects.toHaveProperty(
      'message',
      'NEXT_NOT_FOUND'
    );
    expect(mocks.getRoadmapAdminView).not.toHaveBeenCalled();
  });

  it('shows only items needing attention by default, with the blocker', async () => {
    render(await loadPage());
    expect(screen.getByText('Held item')).toBeTruthy();
    expect(screen.queryByText('Shipped item')).toBeNull();
    expect(
      screen.getByText(
        'blocker.deploy_path_reason:{"path":"path.hold","reason":"path_reason.hostname_cutover"}'
      )
    ).toBeTruthy();
    expect(screen.getByText('facts_unavailable.title')).toBeTruthy();
  });

  it('lists live items under the all filter', async () => {
    render(await loadPage('internal', 'all'));
    expect(screen.getByText('Shipped item')).toBeTruthy();
  });
});
