import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import { renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useInvoiceAttendanceConfig } from '../hooks';

const readSetting = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/internal-api/workspace-configs', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/internal-api/workspace-configs')
  >()),
  getWorkspaceConfig: readSetting,
}));

function renderSetting() {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 1 } },
  });
  return renderHook(() => useInvoiceAttendanceConfig('ws-1'), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe('useInvoiceAttendanceConfig', () => {
  beforeEach(() => {
    readSetting.mockReset();
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('reads the saved value %s', async (value, expected) => {
    readSetting.mockResolvedValue({ value });
    const { result } = renderSetting();
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data).toBe(expected));
  });

  it('bills by attendance when the workspace never chose', async () => {
    readSetting.mockRejectedValue(new InternalApiError('Not set', 404));
    const { result } = renderSetting();
    await waitFor(() => expect(result.current.data).toBe(true));
  });

  it.each([401, 403, 503])(
    'reports a failed read (%i) and gives no value',
    async (status) => {
      readSetting.mockRejectedValue(new InternalApiError('Failed', status));
      const { result } = renderSetting();
      await waitFor(() => expect(result.current.error).toBeTruthy());
      expect(result.current.error).toMatchObject({ status });
      expect(result.current.data).toBeUndefined();
    }
  );
});
