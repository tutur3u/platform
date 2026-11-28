import { expect, test, vi } from 'vitest';
import {
  handleLabsScheduledTick,
  type LabsSimulationDependencies,
} from './scheduled-handler.ts';
import type { SimulationStore } from './simulation-scheduler.ts';

const enabled = {
  WORLDS_CONSOLIDATION_ENABLED: 'true',
  WORLDS_LABS_CRON_ENABLED: 'true',
};
const scheduled = { scheduledTime: 1_790_000_000_000 };

function fixture() {
  const claims = new Set<string>();
  const stopped = new Set<string | null>();
  const store = {
    isStopped: vi.fn(
      async (serverId: string | null) =>
        stopped.has(null) || stopped.has(serverId)
    ),
    listServers: vi.fn(async () => ['server-a']),
    claim: vi.fn<SimulationStore['claim']>(async (scope) => {
      const key = JSON.stringify(scope);
      if (claims.has(key)) return null;
      claims.add(key);
      return key;
    }),
    finish: vi.fn<SimulationStore['finish']>(async () => {}),
  };
  const execute = vi.fn(async () => {});
  const executor = {
    planAction: vi.fn(async () => ({
      kind: 'llm' as const,
      maxSpendUnits: 1,
      execute,
    })),
  };
  const deps = {
    store,
    executor,
    limits: {
      maxServersPerRun: 1,
      maxActionsPerServer: 1,
      maxLlmSpendPerTick: 1,
      maxRetries: 0,
    },
  } satisfies LabsSimulationDependencies;
  return { deps, store, executor, execute, stopped };
}

test.each([
  { WORLDS_CONSOLIDATION_ENABLED: 'false' },
  { WORLDS_CONSOLIDATION_ENABLED: undefined },
  { WORLDS_LABS_CRON_ENABLED: 'false' },
  { WORLDS_LABS_CRON_ENABLED: 'TRUE' },
  { WORLDS_LABS_CRON_ENABLED: undefined },
])(
  'disables the schedule before touching storage or planning (%#)',
  async (flag) => {
    const f = fixture();
    expect(
      await handleLabsScheduledTick(scheduled, { ...enabled, ...flag }, f.deps)
    ).toEqual({ status: 'disabled' });
    expect(f.store.claim).not.toHaveBeenCalled();
    expect(f.store.isStopped).not.toHaveBeenCalled();
    expect(f.store.listServers).not.toHaveBeenCalled();
    expect(f.executor.planAction).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  }
);

test('disables the schedule when runtime adapters are absent', async () => {
  expect(await handleLabsScheduledTick(scheduled, enabled)).toEqual({
    status: 'disabled',
  });
});

test('reuses the original cron window on redelivery and claims a new window at the next time', async () => {
  const f = fixture();
  const run = (scheduledTime: number) =>
    handleLabsScheduledTick({ scheduledTime }, enabled, f.deps);
  expect(await run(scheduled.scheduledTime)).toMatchObject({
    status: 'completed',
    actions: 1,
  });
  expect(await run(scheduled.scheduledTime)).toMatchObject({
    status: 'skipped',
    actions: 0,
  });
  expect(f.store.claim.mock.calls.map(([scope]) => scope)).toEqual([
    { serverId: null, tickWindowId: 'cron-1790000000000' },
    { serverId: 'server-a', tickWindowId: 'cron-1790000000000' },
    { serverId: null, tickWindowId: 'cron-1790000000000' },
  ]);
  expect(await run(scheduled.scheduledTime + 60_000)).toMatchObject({
    status: 'completed',
    actions: 1,
  });
  expect(f.execute).toHaveBeenCalledTimes(2);
});

test.each([null, 'server-a'])(
  'honors the %s stop fence before planning or spending',
  async (serverId) => {
    const f = fixture();
    f.stopped.add(serverId);
    expect(
      await handleLabsScheduledTick(scheduled, enabled, f.deps)
    ).toMatchObject({
      status: 'stopped',
      actions: 0,
      reservedSpendUnits: 0,
    });
    if (serverId === null) expect(f.store.listServers).not.toHaveBeenCalled();
    expect(f.executor.planAction).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  }
);
