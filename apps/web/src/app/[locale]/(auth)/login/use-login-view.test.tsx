// @vitest-environment jsdom
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeQueryClient } from '@/trpc/query';
import { useLoginView } from './use-login-view';

const getView = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/auth', () => ({
  getLoginViewWithInternalApi: getView,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('provider=google'),
}));

it('drops accounts removed in another tab when the sign-in chooser regains focus', async () => {
  const client = makeQueryClient();
  getView
    .mockResolvedValueOnce({
      savedAccounts: [{ id: 'removed' }, { id: 'kept' }],
    })
    .mockResolvedValue({ savedAccounts: [{ id: 'kept' }] });
  const { result, unmount } = renderHook(() => useLoginView(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    await waitFor(() =>
      expect(result.current.data?.savedAccounts).toHaveLength(2)
    );
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    await waitFor(() =>
      expect(result.current.data?.savedAccounts).toEqual([{ id: 'kept' }])
    );
  } finally {
    unmount();
    client.clear();
    focusManager.setFocused(undefined);
  }
});
