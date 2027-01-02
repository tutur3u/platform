import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({
      rpc: (name: string, args: Record<string, unknown>) => ({
        abortSignal: () => mocks.rpc(name, args),
      }),
    }),
  }),
}));

function snapshot(mode?: string) {
  return {
    data: {
      environment: 'production',
      version: '0123456789abcdef0123456789abcdef',
      rules: mode
        ? [
            {
              flagKey: 'PLAN_PURCHASES_OPEN',
              scope: 'platform',
              subjectId: null,
              mode,
              revision: 1,
            },
          ]
        : [],
    },
    error: null,
  };
}

async function load() {
  vi.resetModules();
  return import('./plan-purchases');
}

beforeEach(() => {
  mocks.rpc.mockReset();
  vi.stubEnv('VERCEL_ENV', 'production');
});

describe('plan purchases switch', () => {
  it('opens purchases only through a stored platform rule', async () => {
    mocks.rpc.mockResolvedValue(snapshot('on'));
    const { arePlanPurchasesOpen } = await load();
    await expect(arePlanPurchasesOpen()).resolves.toBe(true);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'feature_flag_read_snapshot',
      { p_environment: 'production' }
    );
  });

  it.each([undefined, 'off', 'staff'])(
    'stays closed with the rule %s',
    async (mode) => {
      mocks.rpc.mockResolvedValue(snapshot(mode));
      const { arePlanPurchasesOpen } = await load();
      await expect(arePlanPurchasesOpen()).resolves.toBe(false);
    }
  );

  it('stays closed while the store cannot be read, whatever the environment says', async () => {
    vi.stubEnv('PLAN_PURCHASES_OPEN', 'true');
    for (const broken of [
      () => Promise.reject(new Error('unreachable')),
      async () => ({ data: null, error: { message: 'denied' } }),
      async () => ({ data: { rules: 'broken' }, error: null }),
    ]) {
      mocks.rpc.mockImplementation(broken);
      const { arePlanPurchasesOpen } = await load();
      await expect(arePlanPurchasesOpen()).resolves.toBe(false);
    }
  });
});
