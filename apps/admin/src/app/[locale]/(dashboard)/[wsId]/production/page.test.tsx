// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductionStatusSnapshot } from '@/lib/production-status/aggregate';

const PIN = 'b'.repeat(40);
const MAIN = 'a'.repeat(40);
const OLD = 'c'.repeat(40);

const mocks = vi.hoisted(() => ({
  authorized: true,
  enforce: vi.fn(),
  getProductionStatus: vi.fn(),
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
vi.mock('@/lib/production-status/production-status.server', () => ({
  getProductionStatus: mocks.getProductionStatus,
}));

const snapshot: ProductionStatusSnapshot = {
  generatedAt: '2026-11-30T12:00:00.000Z',
  github: 'ok',
  main: { sha: MAIN, at: '2026-11-30T11:00:00.000Z' },
  pin: { sha: PIN, at: '2026-11-30T06:00:00.000Z' },
  mainAheadOfPin: 5,
  pendingMigrations: ['20261130111000_b.sql'],
  pendingMigrationsTruncated: false,
  pinRuns: {
    verdict: 'green',
    total: 7,
    succeeded: 7,
    failed: 0,
    pending: 0,
    migrations: 'succeeded',
    migrationsUrl: null,
    failedNames: [],
  },
  projects: [
    {
      id: 'tasks',
      name: 'Tasks',
      group: 'satellite',
      href: 'https://tasks.tuturuuu.com',
      held: false,
      probe: {
        state: 'live',
        sha: PIN,
        builtAt: '2026-11-30T06:38:31.000Z',
        version: '0.73.0',
      },
      drift: { kind: 'on_pin' },
    },
    {
      id: 'calendar',
      name: 'Calendar',
      group: 'satellite',
      href: 'https://calendar.tuturuuu.com',
      held: false,
      probe: {
        state: 'live',
        sha: OLD,
        builtAt: '2026-11-22T10:51:37.000Z',
        version: null,
      },
      drift: {
        kind: 'behind',
        commits: 240,
        days: 8,
        pin: 'older',
        commitAt: '2026-11-22T09:00:00Z',
      },
    },
    {
      id: 'upskii-learn',
      name: 'Upskii learn',
      group: 'external',
      href: 'https://learn.upskii.com',
      held: false,
      probe: { state: 'auth_required' },
      drift: { kind: 'not_compared' },
    },
  ],
  summary: {
    platformTotal: 2,
    platformKnown: 2,
    onPin: 1,
    current: 0,
    behind: 1,
    unreachable: 0,
    allOnPin: false,
    allOnPinAt: null,
    maxDaysBehind: 8,
  },
};

async function loadPage(wsId = 'internal') {
  const { default: Page } = await import('./page');
  return Page({ params: Promise.resolve({ wsId }) });
}

describe('production status page access', () => {
  beforeEach(() => {
    mocks.authorized = true;
    mocks.enforce.mockReset();
    mocks.notFound.mockClear();
    mocks.getProductionStatus.mockReset().mockResolvedValue(snapshot);
  });

  it('is not found for viewers without view_infrastructure', async () => {
    mocks.authorized = false;
    await expect(loadPage()).rejects.toHaveProperty(
      'message',
      'NEXT_NOT_FOUND'
    );
    expect(mocks.getProductionStatus).not.toHaveBeenCalled();
  });

  it('enforces the root workspace before loading any data', async () => {
    mocks.enforce.mockImplementation(async () => {
      throw new Error('NEXT_NOT_FOUND');
    });
    await expect(loadPage('some-team')).rejects.toHaveProperty(
      'message',
      'NEXT_NOT_FOUND'
    );
    expect(mocks.enforce).toHaveBeenCalledWith('some-team');
    expect(mocks.getProductionStatus).not.toHaveBeenCalled();
  });

  it('renders drift worst first, with days behind, for root staff', async () => {
    render(await loadPage());
    expect(mocks.enforce).toHaveBeenCalledWith('internal');
    expect(
      screen.getByText('headline.not_all_on_pin:{"known":2,"onPin":1}')
    ).toBeTruthy();

    const platform = screen.getByRole('region', { name: /groups.satellite/ });
    const rows = within(platform).getAllByRole('row').slice(1);
    expect(rows[0]?.textContent).toContain('Calendar');
    expect(rows[0]?.textContent).toContain('days:{"count":8}');
    expect(rows[1]?.textContent).toContain('state.on_pin');

    const external = screen.getByRole('region', { name: /groups.external/ });
    expect(within(external).getByText('state.auth_required')).toBeTruthy();
    expect(within(external).queryByText('state.unreachable')).toBeNull();
  });
});
