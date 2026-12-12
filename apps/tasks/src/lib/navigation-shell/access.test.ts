import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({
      rpc: (name: string, args: Record<string, unknown>) => ({
        abortSignal: () => mocks.rpc(name, args),
      }),
    }),
  }),
}));

const workspaceId = 'aaaaaaaa-0000-4000-8000-000000000001';
const qaUserId = 'bbbbbbbb-0000-4000-8000-000000000001';
const otherUserId = 'bbbbbbbb-0000-4000-8000-000000000002';
const verifiedAt = '2026-12-01T00:00:00Z';

function snapshot(rules: Record<string, unknown>[]) {
  return {
    data: {
      environment: 'production',
      version: '0123456789abcdef0123456789abcdef',
      rules,
    },
    error: null,
  };
}

const qaAllowList = {
  flagKey: 'TASKS_NAVIGATION_SHELL',
  scope: 'platform',
  subjectId: null,
  mode: 'rollout',
  percentage: 0,
  allowWorkspaceIds: [],
  allowUserIds: [qaUserId],
  revision: 1,
};
const staffRule = {
  flagKey: 'TASKS_NAVIGATION_SHELL',
  scope: 'platform',
  subjectId: null,
  mode: 'staff',
  revision: 2,
};

async function load() {
  vi.resetModules();
  return import('./access');
}

beforeEach(() => {
  mocks.rpc.mockReset();
  vi.stubEnv('VERCEL_ENV', 'production');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('isNavigationShellEnabled', () => {
  it('is off without a platform rule', async () => {
    mocks.rpc.mockResolvedValue(snapshot([]));
    const { isNavigationShellEnabled } = await load();

    await expect(
      isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId })
    ).resolves.toBe(false);
  });

  it('turns on only for allow-listed accounts and verified staff', async () => {
    mocks.rpc.mockResolvedValue(snapshot([qaAllowList]));
    const { isNavigationShellEnabled } = await load();
    await expect(
      isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId })
    ).resolves.toBe(true);
    await expect(
      isNavigationShellEnabled({ user: { id: otherUserId }, workspaceId })
    ).resolves.toBe(false);

    mocks.rpc.mockResolvedValue(snapshot([staffRule]));
    const staff = await load();
    await expect(
      staff.isNavigationShellEnabled({
        user: {
          id: otherUserId,
          email: 'qa@tuturuuu.com',
          email_confirmed_at: verifiedAt,
        },
        workspaceId,
      })
    ).resolves.toBe(true);
    await expect(
      staff.isNavigationShellEnabled({
        user: {
          id: otherUserId,
          email: 'someone@example.com',
          email_confirmed_at: verifiedAt,
        },
        workspaceId,
      })
    ).resolves.toBe(false);
  });

  it('turns off when a refresh fails after an enabling rule was cached', async () => {
    vi.useFakeTimers();
    mocks.rpc.mockResolvedValueOnce(snapshot([qaAllowList]));
    const { isNavigationShellEnabled } = await load();
    await expect(
      isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId })
    ).resolves.toBe(true);

    vi.advanceTimersByTime(61_000);
    mocks.rpc.mockRejectedValueOnce(new Error('store down'));
    await expect(
      isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId })
    ).resolves.toBe(false);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    await expect(
      isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId })
    ).resolves.toBe(false);
  });

  it('reuses a fresh snapshot within a minute', async () => {
    mocks.rpc.mockResolvedValue(snapshot([qaAllowList]));
    const { isNavigationShellEnabled } = await load();
    for (let i = 0; i < 3; i++) {
      await isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId });
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  describe('concurrent reads', () => {
    const qa = { user: { id: qaUserId }, workspaceId };

    function deferredRead() {
      let settle: ((value: unknown) => void) | undefined;
      let fail: ((reason: unknown) => void) | undefined;
      mocks.rpc.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            settle = resolve;
            fail = reject;
          })
      );
      return {
        resolve: (value: unknown) => settle?.(value),
        reject: (reason: unknown) => fail?.(reason),
        started: () => settle !== undefined,
      };
    }

    it('never lets a slower older read overwrite a newer snapshot', async () => {
      const older = deferredRead();
      const { isNavigationShellEnabled } = await load();
      const first = isNavigationShellEnabled(qa);
      await vi.waitFor(() => expect(older.started()).toBe(true));
      mocks.rpc.mockResolvedValueOnce(snapshot([]));
      await expect(isNavigationShellEnabled(qa)).resolves.toBe(false);

      older.resolve(snapshot([qaAllowList]));
      await expect(first).resolves.toBe(true);
      await expect(isNavigationShellEnabled(qa)).resolves.toBe(false);
      expect(mocks.rpc).toHaveBeenCalledTimes(2);
    });

    it('never lets a late older failure evict a newer snapshot', async () => {
      const older = deferredRead();
      const { isNavigationShellEnabled } = await load();
      const first = isNavigationShellEnabled(qa);
      await vi.waitFor(() => expect(older.started()).toBe(true));
      mocks.rpc.mockResolvedValueOnce(snapshot([qaAllowList]));
      await expect(isNavigationShellEnabled(qa)).resolves.toBe(true);

      older.reject(new Error('store down'));
      await expect(first).resolves.toBe(false);
      await expect(isNavigationShellEnabled(qa)).resolves.toBe(true);
      expect(mocks.rpc).toHaveBeenCalledTimes(2);
    });

    it('never lets an older success restore a snapshot a newer failure dropped', async () => {
      const older = deferredRead();
      const { isNavigationShellEnabled } = await load();
      const first = isNavigationShellEnabled(qa);
      await vi.waitFor(() => expect(older.started()).toBe(true));
      mocks.rpc.mockRejectedValueOnce(new Error('store down'));
      await expect(isNavigationShellEnabled(qa)).resolves.toBe(false);

      older.resolve(snapshot([qaAllowList]));
      await expect(first).resolves.toBe(true);
      mocks.rpc.mockResolvedValueOnce(snapshot([]));
      await expect(isNavigationShellEnabled(qa)).resolves.toBe(false);
      expect(mocks.rpc).toHaveBeenCalledTimes(3);
    });
  });

  it('stays off outside the rule environments', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    mocks.rpc.mockResolvedValue(snapshot([qaAllowList]));
    const { isNavigationShellEnabled } = await load();
    await expect(
      isNavigationShellEnabled({ user: { id: qaUserId }, workspaceId })
    ).resolves.toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
