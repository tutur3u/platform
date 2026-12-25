import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: toastError, success: vi.fn() },
}));
import { useApprovals } from './use-approvals';

afterEach(() => vi.unstubAllGlobals());

it('closes and reloads a post that changed after it was opened', async () => {
  const post = (reviewed: string) => ({ id: 'post:student', reviewed });
  let listed = post('first');
  const sent: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'PUT')
        return Response.json({ items: [listed], totalCount: 1, totalPages: 1 });
      sent.push(JSON.parse(String(init.body)));
      listed = post('second');
      return Response.json({ code: 'post_changed' }, { status: 409 });
    })
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { result } = renderHook(
    () => useApprovals({ wsId: 'workspace', kind: 'posts' }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  await waitFor(() => expect(result.current.items).toHaveLength(1));
  act(() => result.current.setDetailItem(result.current.items[0]!));
  act(() => result.current.approveItem('post:student'));

  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith('actions.postChanged')
  );
  expect(sent).toEqual([expect.objectContaining({ reviewed: 'first' })]);
  expect(result.current.detailItem).toBeNull();
  await waitFor(() =>
    expect(result.current.items[0]).toMatchObject({ reviewed: 'second' })
  );
});
