// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SheetsHomePage from './page';

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  listItems: vi.fn(),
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
  getLocale: async () => 'en',
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: () => mocks.session(),
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: () => ({ baseUrl: 'https://tuturuuu.com' }),
}));
vi.mock('@tuturuuu/internal-api/office', () => ({
  workspaceOffice: () => ({
    getContext: mocks.getContext,
    listItems: mocks.listItems,
  }),
}));
vi.mock('@tuturuuu/ui/office/workspace/office-item-list', () => ({
  OfficeItemList: () => <div data-testid="sheets-list" />,
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ id: 'user-1' });
  mocks.getContext.mockResolvedValue({
    ws_id: '00000000-0000-4000-8000-000000000001',
    kind: 'sheet',
    can_create: true,
  });
  mocks.listItems.mockResolvedValue({ items: [], next_cursor: null });
});

describe('SheetsHomePage personal not-enabled state', () => {
  it('renders a clear not-enabled empty state when Sheets is disabled in personal', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Sheets disabled', 404)
    );
    render(
      await SheetsHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(screen.getByText('not_enabled_title')).toBeTruthy();
    expect(screen.getByText('not_enabled_description')).toBeTruthy();
    expect(mocks.listItems).not.toHaveBeenCalled();
  });

  it('keeps 404 for personal when auth fails with 401', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Unauthorized', 401)
    );
    await expect(
      SheetsHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('keeps 404 for non-personal workspaces when disabled or missing', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Sheets disabled', 404)
    );
    await expect(
      SheetsHomePage({
        params: Promise.resolve({ wsId: 'acme' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('renders the workbook list when Sheets is enabled', async () => {
    render(
      await SheetsHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(screen.getByTestId('sheets-list')).toBeTruthy();
  });
});
