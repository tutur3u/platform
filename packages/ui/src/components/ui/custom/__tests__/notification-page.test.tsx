import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationPage } from '../notification-page';
import { DEFAULT_NOTIFICATION_PAGE_ALL_LABELS } from '../notification-page-labels';
import { NotificationRuntime } from '../notification-runtime';
import {
  fakeApi,
  notification,
  stubBrowser,
} from './notification-popover-fixtures';

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

// Fixture rows are minutes old; a midday clock keeps them in "Today" whenever
// the suite runs, including just after local midnight.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const midday = new Date();
  midday.setHours(12, 0, 0, 0);
  vi.setSystemTime(midday);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NotificationRuntime
        value={{
          params: { wsId: 'personal' },
          pathname: '/personal/notifications',
          router: { push: vi.fn(), refresh: vi.fn() },
          Link: ({ children, ...props }) => <a {...props}>{children}</a>,
          realtime: false,
        }}
      >
        <NotificationPage
          userId="user-1"
          taskWsId="personal"
          labels={DEFAULT_NOTIFICATION_PAGE_ALL_LABELS}
          settingsHref="/personal/settings/notifications"
        />
      </NotificationRuntime>
    </QueryClientProvider>
  );
  return { ...view, client };
}

const rows = () => [
  notification('a', 5, { type: 'task_mention' }),
  notification('b', 10, { type: 'mail_received' }),
  notification('c', 15, { type: 'time_tracking_request_approved' }),
];

const toolbar = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-notification-toolbar]')!;

describe('NotificationPage', () => {
  it('opens on Unread and groups rows into time sections', async () => {
    const api = fakeApi(rows());
    stubBrowser(api.fetch);
    renderPage();
    expect(await screen.findByText('Title a')).toBeInTheDocument();
    const list = api.calls.find(
      (c) => c.method === 'GET' && c.url.includes('/api/v1/notifications?')
    );
    expect(list?.url).toContain('unreadOnly=true');
    expect(screen.getByRole('button', { name: /^Unread/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
  });

  it('selects with X and Shift+X and marks the selection read in bulk', async () => {
    const api = fakeApi(rows());
    stubBrowser(api.fetch);
    renderPage();
    const first = (await screen.findByText('Title a')).closest('li')!;
    first.focus();
    fireEvent.keyDown(first, { key: 'x' });
    const third = screen.getByText('Title c').closest('li')!;
    third.focus();
    fireEvent.keyDown(third, { key: 'x', shiftKey: true });
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    // Every selected row in Unread is already unread.
    expect(
      within(toolbar(document.body)).getByRole('button', {
        name: 'Mark as unread',
      })
    ).toBeDisabled();

    const { container } = { container: document.body };
    fireEvent.click(
      within(toolbar(container)).getByRole('button', { name: 'Mark as read' })
    );
    await waitFor(() =>
      expect(
        api.calls.filter(
          (c) =>
            c.method === 'PATCH' &&
            (c.body as { read?: boolean } | undefined)?.read === true
        )
      ).toHaveLength(3)
    );
    await waitFor(() =>
      expect(screen.queryByText('3 selected')).not.toBeInTheDocument()
    );
    // Unread is now empty, so select-all is disabled and focus moves to the
    // heading instead of the page body.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Notifications' })
      )
    );
  });

  it('does not retry a failed next page until Retry', async () => {
    const data = Array.from({ length: 35 }, (_, i) =>
      notification(`n${i}`, i + 1)
    );
    const api = fakeApi(data);
    const pageCalls = () =>
      api.calls.filter(
        (c) => c.method === 'GET' && c.url.includes('offset=30')
      );
    const fetch = vi.fn(async (...args: Parameters<typeof api.fetch>) => {
      const response = await api.fetch(...args);
      return String(args[0]).includes('offset=30')
        ? new Response('{}', { status: 500 })
        : response;
    });
    stubBrowser(fetch as unknown as typeof globalThis.fetch);
    // The end of the list is always on screen.
    class VisibleObserver {
      constructor(private callback: IntersectionObserverCallback) {}
      observe() {
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', VisibleObserver);
    renderPage();
    expect(
      await screen.findByRole('button', { name: 'Retry' })
    ).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pageCalls()).toHaveLength(1);
  });

  it('clears the selection with Escape', async () => {
    const api = fakeApi(rows());
    stubBrowser(api.fetch);
    renderPage();
    const first = (await screen.findByText('Title a')).closest('li')!;
    first.focus();
    fireEvent.keyDown(first, { key: ' ' });
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(first);
  });

  it('groups by app', async () => {
    const api = fakeApi(rows());
    stubBrowser(api.fetch);
    renderPage();
    await screen.findByText('Title a');
    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    for (const name of ['Tasks', 'Mail', 'Track'])
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
  });
});
