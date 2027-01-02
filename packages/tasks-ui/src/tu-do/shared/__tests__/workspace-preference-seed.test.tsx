import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useUserConfig } from '@tuturuuu/ui/hooks/use-user-config';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getUserConfig = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api/users')>()),
  getUserConfig,
}));

import { useWorkspacePreferenceSeed } from '../workspace-preference-seed';

function Value({ id }: { id: string }) {
  const { data } = useUserConfig(id, 'browser default');
  return <p data-testid={id}>{String(data)}</p>;
}

function Seeded({
  values,
  snapshotAt,
  children,
}: {
  values: Record<string, string | null>;
  snapshotAt: number;
  children: ReactNode;
}) {
  useWorkspacePreferenceSeed(values, snapshotAt);
  return children;
}

function mount(
  client: QueryClient,
  values: Record<string, string | null>,
  snapshotAt: number
) {
  return render(
    <QueryClientProvider client={client}>
      <Value id="SORBET_THEME" />
      <Seeded values={values} snapshotAt={snapshotAt}>
        <Value id="TASK_OPEN_MODE" />
        <Value id="TASK_SOUND_EFFECTS_ENABLED" />
      </Seeded>
    </QueryClientProvider>
  );
}

const all = {
  SORBET_THEME: 'mint',
  TASK_OPEN_MODE: 'page',
  TASK_SOUND_EFFECTS_ENABLED: null,
};

describe('useWorkspacePreferenceSeed', () => {
  let client: QueryClient;
  beforeEach(() => {
    getUserConfig.mockReset().mockResolvedValue({ value: 'from request' });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  afterEach(cleanup);

  it('shows the read values without a request, inside and beside the page', () => {
    mount(client, all, Date.now());
    expect(screen.getByTestId('SORBET_THEME').textContent).toBe('mint');
    expect(screen.getByTestId('TASK_OPEN_MODE').textContent).toBe('page');
    expect(screen.getByTestId('TASK_SOUND_EFFECTS_ENABLED').textContent).toBe(
      'true'
    );
    expect(getUserConfig).not.toHaveBeenCalled();
  });

  it('requests only a preference the server did not read', async () => {
    const { TASK_OPEN_MODE: _unread, ...read } = all;
    mount(client, read, Date.now());
    await waitFor(() =>
      expect(screen.getByTestId('TASK_OPEN_MODE').textContent).toBe(
        'from request'
      )
    );
    expect(getUserConfig.mock.calls).toEqual([['TASK_OPEN_MODE']]);
  });

  it('keeps a value written after the server read', () => {
    const now = Date.now();
    client.setQueryData(['user-config', 'TASK_OPEN_MODE'], 'dialog', {
      updatedAt: now,
    });
    mount(client, all, now - 1_000);
    expect(screen.getByTestId('TASK_OPEN_MODE').textContent).toBe('dialog');
  });

  it('keeps cached values while a change is being saved', () => {
    const now = Date.now();
    client.setQueryData(['user-config', 'TASK_OPEN_MODE'], 'dialog', {
      updatedAt: now - 1_000,
    });
    void client
      .getMutationCache()
      .build(client, { mutationFn: () => new Promise<never>(() => {}) })
      .execute(undefined);
    mount(client, all, now);
    expect(screen.getByTestId('TASK_OPEN_MODE').textContent).toBe('dialog');
  });
});
