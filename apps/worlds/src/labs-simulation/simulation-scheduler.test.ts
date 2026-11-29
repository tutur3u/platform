import { describe, expect, it, vi } from 'vitest';
import {
  createSimulationScheduler,
  type PlannedAction,
  SIMULATION_RUN_TIMEOUT_MS,
  type SimulationLimits,
  type SimulationStore,
  type TickResult,
} from './simulation-scheduler.ts';

function fixture(overrides: Partial<SimulationLimits> = {}) {
  const fences = new Map<string | null, boolean>([
    [null, false],
    ['a', false],
    ['b', false],
  ]);
  const claims = new Map<string, TickResult | null>();
  const store: SimulationStore = {
    isStopped: vi.fn(
      async (serverId) =>
        fences.get(null) !== false || fences.get(serverId) !== false
    ),
    listServers: vi.fn(async () => ['a', 'b', 'c']),
    async claim(scope) {
      const key = JSON.stringify(scope);
      if (claims.has(key)) return null;
      claims.set(key, null);
      return key;
    },
    async finish(key, result) {
      claims.set(key, result);
    },
  };
  const limits = {
    maxServersPerRun: 2,
    maxActionsPerServer: 2,
    maxLlmSpendPerTick: 5,
    maxRetries: 1,
    ...overrides,
  };
  let now = 0;
  const execute = vi.fn(async () => {});
  const planAction = vi.fn(async (): Promise<PlannedAction> => ({
    kind: 'llm',
    maxSpendUnits: 2,
    execute,
  }));
  return {
    advance: (ms: number) => {
      now += ms;
    },
    claims,
    execute,
    fences,
    planAction,
    restart: () =>
      createSimulationScheduler({
        store,
        limits,
        planAction,
        clock: () => now,
      }),
    store,
  };
}

describe('Labs simulation scheduler', () => {
  it('caps servers, action attempts, and worst-case spend for the entire cron window', async () => {
    const f = fixture();
    const run = await f.restart().run('window-1');
    expect(f.store.listServers).toHaveBeenCalledWith(2);
    expect(run).toEqual({
      status: 'completed',
      actions: 2,
      reservedSpendUnits: 4,
      ticks: [
        {
          serverId: 'a',
          status: 'completed',
          actions: 2,
          reservedSpendUnits: 4,
        },
        { serverId: 'b', status: 'skipped', actions: 0, reservedSpendUnits: 0 },
      ],
    });
    expect(f.execute).toHaveBeenCalledTimes(2);
    expect(f.planAction).toHaveBeenCalledTimes(3);
  });

  it('enforces the server and action caps even for free actions', async () => {
    const f = fixture({ maxActionsPerServer: 1 });
    f.planAction.mockResolvedValue({ kind: 'local', execute: f.execute });
    const run = await f.restart().run('window-1');
    expect(
      run.ticks.map(({ serverId, actions }) => [serverId, actions])
    ).toEqual([
      ['a', 1],
      ['b', 1],
    ]);
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it('claims a window atomically across concurrent deliveries and process restart', async () => {
    const f = fixture();
    const deliveries = await Promise.all([
      f.restart().run('same-window'),
      f.restart().run('same-window'),
    ]);
    expect(deliveries.map(({ status }) => status).sort()).toEqual([
      'completed',
      'skipped',
    ]);
    expect((await f.restart().run('same-window')).status).toBe('skipped');
    expect([...f.claims.keys()].map((key) => JSON.parse(key))).toEqual([
      { serverId: null, tickWindowId: 'same-window' },
      { serverId: 'a', tickWindowId: 'same-window' },
      { serverId: 'b', tickWindowId: 'same-window' },
    ]);
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it('skips all scheduling work with a stopped or missing global fence', async () => {
    const f = fixture();
    f.fences.delete(null);
    expect((await f.restart().run('window-1')).status).toBe('stopped');
    expect(f.store.listServers).not.toHaveBeenCalled();
    expect(f.planAction).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
    expect([...f.claims.values()]).toEqual([
      { status: 'stopped', actions: 0, reservedSpendUnits: 0 },
    ]);
  });

  it('blocks a stopped server before planning and leaves other servers eligible', async () => {
    const f = fixture();
    f.fences.set('a', true);
    const run = await f.restart().run('window-1');
    expect(run.ticks.map(({ serverId, status }) => [serverId, status])).toEqual(
      [
        ['a', 'stopped'],
        ['b', 'completed'],
      ]
    );
    expect(f.planAction.mock.calls).toHaveLength(2);
    expect(f.planAction).toHaveBeenCalledWith({
      serverId: 'b',
      tickWindowId: 'window-1',
      actionIndex: 0,
    });
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it.each([null, 'a'])(
    'rechecks fence %s after planning and before billable dispatch',
    async (fence) => {
      const f = fixture({ maxServersPerRun: 1 });
      f.planAction.mockImplementation(async () => {
        f.fences.set(fence, true);
        return { kind: 'llm', maxSpendUnits: 1, execute: f.execute };
      });
      const run = await f.restart().run('window-1');
      expect(run).toMatchObject({
        status: 'stopped',
        actions: 0,
        reservedSpendUnits: 0,
      });
      expect(f.execute).not.toHaveBeenCalled();
    }
  );

  it('fails a tick when retryable planning exhausts its retry cap', async () => {
    const f = fixture({ maxRetries: 2, maxServersPerRun: 1 });
    f.planAction.mockResolvedValue({ kind: 'retry' });
    expect(await f.restart().run('window-1')).toMatchObject({
      status: 'failed',
      actions: 0,
    });
    expect(f.planAction).toHaveBeenCalledTimes(3);
    expect(f.execute).not.toHaveBeenCalled();
    expect((await f.restart().run('window-1')).status).toBe('skipped');
    expect(f.planAction).toHaveBeenCalledTimes(3);
  });

  it('never retries a dispatch whose provider outcome is unknown and retains its reserved spend', async () => {
    const f = fixture();
    f.execute.mockRejectedValueOnce(new Error('connection lost after send'));
    const run = await f.restart().run('window-1');
    expect(run).toMatchObject({
      status: 'failed',
      actions: 2,
      reservedSpendUnits: 4,
    });
    expect(run.ticks[0]).toMatchObject({
      status: 'failed',
      actions: 1,
      reservedSpendUnits: 2,
    });
    expect(f.execute).toHaveBeenCalledTimes(2);
    expect((await f.restart().run('window-1')).status).toBe('skipped');
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it('rechecks the deadline after planning before dispatch', async () => {
    const f = fixture({ maxServersPerRun: 1 });
    f.planAction.mockImplementationOnce(async () => {
      f.advance(SIMULATION_RUN_TIMEOUT_MS);
      return { kind: 'llm', maxSpendUnits: 1, execute: f.execute };
    });
    expect((await f.restart().run('window-1')).status).toBe('failed');
    expect(f.execute).not.toHaveBeenCalled();
  });
});

it.each([0, -1, 1.5, NaN, Infinity, 1_000_001])(
  'never dispatches an invalid provider spend reservation (%s)',
  async (maxSpendUnits) => {
    const f = fixture({ maxServersPerRun: 1 });
    f.planAction.mockResolvedValue({
      kind: 'llm',
      maxSpendUnits,
      execute: f.execute,
    });
    await expect(f.restart().run('window-1')).resolves.toMatchObject({
      status: 'failed',
      actions: 0,
      reservedSpendUnits: 0,
    });
    expect(f.planAction).toHaveBeenCalledTimes(1);
    expect(f.execute).not.toHaveBeenCalled();
  }
);

it('allows exactly the remaining reservation and suppresses further billable dispatch', async () => {
  const f = fixture({ maxLlmSpendPerTick: 2 });
  await expect(f.restart().run('window-1')).resolves.toMatchObject({
    status: 'completed',
    actions: 1,
    reservedSpendUnits: 2,
  });
  expect(f.execute).toHaveBeenCalledTimes(1);
});
