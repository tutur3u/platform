// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InvoiceSettings from './invoice-settings';

const KEY = 'INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING';
const mocks = vi.hoisted(() => ({
  configs: {} as Record<string, string | null>,
  keys: [] as string[],
}));

vi.mock('@tuturuuu/ui/hooks/use-workspace-config', () => ({
  useWorkspaceConfigs: (_wsId: string, keys: string[]) => {
    mocks.keys = keys;
    return { data: mocks.configs, isLoading: false, isError: false };
  },
}));
vi.mock('@/hooks/use-transaction-categories', () => ({
  useTransactionCategories: () => ({ data: [], isLoading: false }),
}));
vi.mock('@/hooks/use-workspace-user-groups', () => ({
  useWorkspaceUserGroups: () => ({ data: [], isLoading: false }),
}));
vi.mock('./blocked-creation-groups', () => ({ default: () => null }));
vi.mock('./blocked-pending-groups', () => ({ default: () => null }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const fetchMock = vi.fn();

function renderSettings() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InvoiceSettings workspaceId="ws-1" />
    </QueryClientProvider>
  );
  return screen.getByRole('switch', {
    name: 'hide_blocked_group_members_label',
  });
}

beforeEach(() => {
  mocks.configs = {};
  fetchMock.mockReset().mockResolvedValue(Response.json({}));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('is off by default and saves only the switched setting', async () => {
  const control = renderSettings();
  expect(mocks.keys).toContain(KEY);
  expect(control.getAttribute('aria-checked')).toBe('false');

  fireEvent.click(control);
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(url).toBe('/api/v1/workspaces/ws-1/settings/configs');
  expect(JSON.parse(init.body)).toEqual({ [KEY]: 'true' });
});

it('shows a saved setting and can switch it off', async () => {
  mocks.configs = { [KEY]: 'true' };
  const control = renderSettings();
  expect(control.getAttribute('aria-checked')).toBe('true');

  fireEvent.click(control);
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).toEqual({
    [KEY]: 'false',
  });
});
