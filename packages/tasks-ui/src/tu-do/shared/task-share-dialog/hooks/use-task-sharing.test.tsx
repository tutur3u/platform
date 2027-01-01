import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { useTaskSharing } from './use-task-sharing';

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

describe('useTaskSharing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    [
      'its own translated text',
      { code: 'TASK_SHARE_EDIT_NOT_ALLOWED', error: 'English text' },
      'common.task_sharing.errors.edit_not_allowed',
    ],
    ['the server text otherwise', { error: 'Server text' }, 'Server text'],
  ])('shows a refused raise with %s', async (_label, body, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(body, { status: 403 }))
    );
    const { result } = renderHook(() => useTaskSharing('ws', 'task', false), {
      wrapper,
    });
    await act(async () => {
      await expect(
        result.current.handleUpdatePermission('share', 'edit')
      ).rejects.toThrow(message);
    });
    expect(toast.error).toHaveBeenCalledWith(message);
  });
});
