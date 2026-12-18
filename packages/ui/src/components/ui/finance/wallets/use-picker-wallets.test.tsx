import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { usePickerWallets } from './use-picker-wallets';

vi.mock('@tuturuuu/internal-api/finance', () => ({
  listWallets: vi.fn(async () => [
    { id: 'cash', name: 'Cash' },
    { id: 'old', name: 'Old', archived_at: '2026-12-01T00:00:00.000Z' },
  ]),
}));

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('usePickerWallets', () => {
  it('offers only active wallets for new records', async () => {
    const { result } = renderHook(() => usePickerWallets('ws-1'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((wallet) => wallet.id)).toEqual(['cash']);
  });

  it('keeps the archived wallet an existing record already uses', async () => {
    const { result } = renderHook(() => usePickerWallets('ws-1', ['old']), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((wallet) => wallet.id)).toEqual([
      'cash',
      'old',
    ]);
  });
});
