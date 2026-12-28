import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWorkspaceUserGroups } from './use-workspace-user-groups';

afterEach(() => vi.unstubAllGlobals());

it('keeps lists with archived groups apart from lists of active groups', async () => {
  const active = { archived: false, id: 'class', is_guest: false, name: 'A' };
  const archived = { archived: true, id: 'guests', is_guest: true, name: 'B' };
  const statuses: (string | null)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      const status = new URL(url, 'http://localhost').searchParams.get(
        'status'
      );
      statuses.push(status);
      const data = status === 'all' ? [active, archived] : [active];
      return Response.json({ count: data.length, data });
    })
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { result } = renderHook(
    () => ({
      active: useWorkspaceUserGroups('workspace'),
      all: useWorkspaceUserGroups('workspace', { includeArchived: true }),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );

  await waitFor(() => {
    expect(result.current.active.isSuccess).toBe(true);
    expect(result.current.all.isSuccess).toBe(true);
  });
  expect(result.current.active.data?.map(({ id }) => id)).toEqual(['class']);
  expect(result.current.all.data?.map(({ id }) => id)).toEqual([
    'class',
    'guests',
  ]);
  expect(statuses).toHaveLength(2);
  expect(statuses).toEqual(expect.arrayContaining([null, 'all']));
});
