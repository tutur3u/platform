import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUserBooleanConfig } from './use-user-config';

const getUserConfig = vi.fn();
const updateUserConfig = vi.fn();

vi.mock('@tuturuuu/internal-api/users', () => ({
  getUserConfig: (...args: unknown[]) => getUserConfig(...args),
  updateUserConfig: (...args: unknown[]) => updateUserConfig(...args),
}));

function renderBooleanConfig() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useUserBooleanConfig('SHOW_VERSION_BADGE', false), {
    wrapper,
  });
}

describe('useUserBooleanConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reverts a rejected save when the read was rejected too', async () => {
    getUserConfig.mockRejectedValue(new Error('Forbidden'));
    updateUserConfig.mockRejectedValue(new Error('Forbidden'));
    const { result } = renderBooleanConfig();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.setValue(true));
    await waitFor(() => expect(updateUserConfig).toHaveBeenCalled());

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.value).toBe(false);
  });

  it('restores the saved value when a change is rejected', async () => {
    getUserConfig.mockResolvedValue({ value: 'true' });
    updateUserConfig.mockRejectedValue(new Error('Forbidden'));
    const { result } = renderBooleanConfig();
    await waitFor(() => expect(result.current.value).toBe(true));

    act(() => result.current.setValue(false));

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.value).toBe(true);
  });
});
