// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SheetsHomePage from './page';

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  listItems: vi.fn(),
  // A spy marks the promises it returns as handled, so the unhandled-rejection
  // check returns the raw page promise from a plain function instead.
  rawPage: null as null | (() => Promise<unknown>),
  session: vi.fn(),
}));

vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: async () => {},
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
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
    listItems: (...args: unknown[]) => {
      const page = mocks.listItems(...args);
      return mocks.rawPage ? mocks.rawPage() : page;
    },
  }),
}));
vi.mock('@tuturuuu/ui/office/workspace/office-item-list', () => ({
  OfficeItemList: () => <div data-testid="sheets-list" />,
}));

afterEach(cleanup);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rawPage = null;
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
    mocks.listItems.mockResolvedValue({
      items: [{ id: 'hidden', kind: 'sheet' }],
      next_cursor: null,
    });
    render(
      await SheetsHomePage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(screen.getByText('not_enabled_title')).toBeTruthy();
    expect(screen.getByText('not_enabled_description')).toBeTruthy();
    expect(screen.queryByTestId('sheets-list')).toBeNull();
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SheetsHomePage list loading', () => {
  const props = (wsId: string) => ({
    params: Promise.resolve({ wsId }),
    searchParams: Promise.resolve({}),
  });

  it('requests the first page while admission is still pending', async () => {
    const context = deferred<unknown>();
    mocks.getContext.mockReturnValue(context.promise);

    const rendering = SheetsHomePage(props('acme'));
    await tick();

    expect(mocks.listItems).toHaveBeenCalledOnce();
    context.resolve({
      ws_id: '00000000-0000-4000-8000-000000000001',
      kind: 'sheet',
      can_create: false,
    });
    render(await rendering);
    expect(screen.getByTestId('sheets-list')).toBeTruthy();
  });

  it.each([403, 404])(
    'waits for and drops a resolved page when admission answers %i',
    async (status) => {
      const page = deferred<unknown>();
      mocks.listItems.mockReturnValue(page.promise);
      mocks.getContext.mockRejectedValue(
        new InternalApiError('refused', status)
      );

      let settled = false;
      const rendering = SheetsHomePage(props('acme')).finally(() => {
        settled = true;
      });
      await tick();
      expect(settled).toBe(false);

      page.resolve({ items: [{ id: 'hidden' }], next_cursor: null });
      await expect(rendering).rejects.toThrow('NOT_FOUND');
    }
  );

  it('leaves no unhandled rejection when the page fails while admission refuses', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const context = deferred<unknown>();
      mocks.getContext.mockReturnValue(context.promise);
      mocks.rawPage = () =>
        Promise.reject(new InternalApiError('refused', 403));

      const rendering = SheetsHomePage(props('acme'));
      await tick();
      context.reject(new InternalApiError('refused', 404));

      await expect(rendering).rejects.toThrow('NOT_FOUND');
      await tick();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('hides the list when the page is refused after admission', async () => {
    mocks.listItems.mockRejectedValue(new InternalApiError('refused', 404));

    await expect(SheetsHomePage(props('acme'))).rejects.toThrow('NOT_FOUND');
  });
});
