import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  eq: vi.fn(),
  ids: vi.fn(),
  result: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

const { readWorkspaceUserConfigs } =
  await import('./user-config-values.server');

describe('readWorkspaceUserConfigs', () => {
  const signal = new AbortController().signal;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: (column: string, value: string) => {
            mocks.eq(column, value);
            return {
              in: (_column: string, ids: string[]) => {
                mocks.ids(ids);
                return { abortSignal: () => mocks.result() };
              },
            };
          },
        }),
      }),
    });
  });

  it("reads one actor's values in one query, without staff preferences", async () => {
    mocks.result.mockResolvedValue({
      data: [{ id: 'SORBET_THEME', value: 'mint' }],
      error: null,
    });

    const values = await readWorkspaceUserConfigs('user-1', signal);

    expect(values).toMatchObject({
      SORBET_THEME: 'mint',
      TASK_OPEN_MODE: null,
    });
    expect(mocks.eq).toHaveBeenCalledExactlyOnceWith('user_id', 'user-1');
    expect(mocks.result).toHaveBeenCalledOnce();
    expect(mocks.ids.mock.calls[0]?.[0]).not.toContain('SHOW_VERSION_BADGE');
    expect(values).not.toHaveProperty('SHOW_VERSION_BADGE');
  });

  it('leaves every preference to the browser when the read fails', async () => {
    mocks.result.mockResolvedValue({ data: null, error: { code: '57014' } });
    await expect(readWorkspaceUserConfigs('user-1', signal)).resolves.toEqual(
      {}
    );
    mocks.createAdminClient.mockRejectedValueOnce(new Error('offline'));
    await expect(readWorkspaceUserConfigs('user-1', signal)).resolves.toEqual(
      {}
    );
  });
});
