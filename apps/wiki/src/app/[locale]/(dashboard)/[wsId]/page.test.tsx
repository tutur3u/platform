// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WikiHomePage from './page';

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  session: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: () => mocks.session(),
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: () => ({ baseUrl: 'https://tuturuuu.com' }),
}));
vi.mock('@tuturuuu/internal-api/wiki', () => ({
  workspaceWiki: () => ({
    getWorkspaceContext: mocks.getContext,
  }),
}));
vi.mock('./_components/wiki-home', () => ({
  WikiHome: () => <div data-testid="wiki-home" />,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ id: 'user-1' });
  mocks.getContext.mockResolvedValue({
    ws_id: '00000000-0000-4000-8000-000000000001',
    can_create: true,
  });
});

describe('WikiHomePage personal not-enabled state', () => {
  it('renders a clear not-enabled empty state when Wiki is disabled in personal with 403', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Wiki is disabled', 403)
    );
    render(
      await WikiHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
      })
    );
    expect(screen.getByText('not_enabled_title')).toBeTruthy();
    expect(screen.getByText('not_enabled_description')).toBeTruthy();
  });

  it('renders a clear not-enabled empty state when Wiki is missing in personal with 404', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Wiki page not found', 404)
    );
    render(
      await WikiHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
      })
    );
    expect(screen.getByText('not_enabled_title')).toBeTruthy();
    expect(screen.getByText('not_enabled_description')).toBeTruthy();
  });

  it('keeps 404 for personal when auth fails with 401', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Unauthorized', 401)
    );
    await expect(
      WikiHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('keeps 404 for non-personal workspaces when disabled or missing', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Wiki is disabled', 403)
    );
    await expect(
      WikiHomePage({
        params: Promise.resolve({ wsId: 'acme' }),
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('renders the Wiki home when Wiki is enabled', async () => {
    render(
      await WikiHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
      })
    );
    expect(screen.getByTestId('wiki-home')).toBeTruthy();
  });
});
