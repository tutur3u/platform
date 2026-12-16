import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { getLaunchableApp } from '@tuturuuu/utils/launchable-apps';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppsLauncherAccess } from './use-apps-launcher-access';

const mock = vi.hoisted(() => ({
  load: vi.fn(),
  actor: { actorId: 'actor-a', assertActive: vi.fn() },
}));

vi.mock('@tuturuuu/internal-api/settings', () => ({
  getWorkspaceAppAccess: mock.load,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  useWorkspaceActor: () => mock.actor,
}));

function mount(workspaceId?: string) {
  const client = new QueryClient();
  return renderHook(
    ({ id }) => useAppsLauncherAccess(true, id ? { id } : undefined),
    {
      initialProps: { id: workspaceId },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
}

const calendar = getLaunchableApp('calendar')!;
const shortener = getLaunchableApp('shortener')!;
const tools = getLaunchableApp('tools')!;

afterEach(() => {
  cleanup();
  mock.load.mockReset();
  mock.actor.actorId = 'actor-a';
});

describe('Apps launcher permission data', () => {
  it('checks personal destinations while keeping public destinations available', async () => {
    mock.load.mockResolvedValue({ available: [] });
    const { result } = mount();
    expect(result.current(calendar)).toBe('checking');
    expect(result.current(shortener)).toBe('checking');
    expect(result.current(tools)).toBe('allowed');
    await waitFor(() => expect(result.current(calendar)).toBe('blocked'));
    expect(result.current(shortener)).toBe('blocked');
    expect(mock.load).toHaveBeenCalledWith('personal');
  });

  it('discards access from other workspaces and actors', async () => {
    mock.load
      .mockResolvedValueOnce({ available: ['calendar'] })
      .mockResolvedValue({ available: [] });
    const { result, rerender } = mount('workspace-a');
    await waitFor(() => expect(result.current(calendar)).toBe('allowed'));
    mock.actor.actorId = 'actor-b';
    rerender({ id: 'workspace-a' });
    expect(result.current(calendar)).toBe('checking');
    await waitFor(() => expect(result.current(calendar)).toBe('blocked'));
    rerender({ id: 'workspace-b' });
    expect(result.current(calendar)).toBe('checking');
    await waitFor(() => expect(result.current(calendar)).toBe('blocked'));
    expect(mock.load.mock.calls).toEqual([
      ['workspace-a'],
      ['workspace-a'],
      ['workspace-b'],
    ]);
  });

  it('fails closed when the permission request fails', async () => {
    mock.load.mockRejectedValue(new Error('network error'));
    const { result } = mount();
    await waitFor(() => expect(result.current(calendar)).toBe('unavailable'));
  });

  it('distinguishes denied membership from an unavailable service', async () => {
    mock.load.mockRejectedValue(new InternalApiError('Forbidden', 403));
    const { result } = mount();
    await waitFor(() => expect(result.current(calendar)).toBe('blocked'));
  });
});
