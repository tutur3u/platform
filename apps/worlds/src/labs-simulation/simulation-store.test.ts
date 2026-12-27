import { expect, it, vi } from 'vitest';
import { SIMULATION_RUN_TIMEOUT_MS } from './simulation-scheduler.ts';
import { createPostgresSimulationStore } from './simulation-store.ts';

const serverId = '00000000-0000-4000-8000-000000000001';
const claimId = '00000000-0000-4000-8000-000000000002';

function fixture() {
  type Query = Parameters<typeof createPostgresSimulationStore>[0];
  const query =
    vi.fn<(...args: Parameters<Query>) => Promise<readonly unknown[]>>();
  const store = createPostgresSimulationStore(query as Query);
  return { store, query };
}

it.each([null, serverId])(
  'requires an explicitly open fence for %s',
  async (scope) => {
    const { query, store } = fixture();
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ stopped: true }])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{ stopped: false }]);
    await expect(store.isStopped(scope)).resolves.toBe(true);
    await expect(store.isStopped(scope)).resolves.toBe(true);
    await expect(store.isStopped(scope)).resolves.toBe(true);
    await expect(store.isStopped(scope)).resolves.toBe(false);
    expect(query).toHaveBeenCalledTimes(4);
    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(
        'where server_id is null or server_id = $1::uuid'
      ),
      [scope]
    );
    expect(query.mock.calls[0]?.[0]).toContain(
      'case when $1::uuid is null then 1 else 2 end'
    );
  }
);

it('requests only enabled, unfenced simulation servers in stable order with a parameterized cap', async () => {
  const { query, store } = fixture();
  query.mockResolvedValueOnce([{ id: serverId }]);
  await expect(store.listServers(2)).resolves.toEqual([serverId]);
  const sql = query.mock.calls[0]?.[0] ?? '';
  expect(query).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining(
      "where enabled and settings -> 'simulationCronEnabled' = 'true'::jsonb"
    ),
    [2]
  );
  expect(sql).toContain('where server_id is null and not stopped');
  expect(sql).toContain(
    'where server_id = private.worlds_labs_servers.id and not stopped'
  );
  expect(sql.indexOf('private.worlds_labs_stop_fences')).toBeLessThan(
    sql.indexOf('order by id limit $1::integer')
  );
});

it.each([null, serverId])(
  'claims a window once and fences stale recovery for %s',
  async (scope) => {
    const { query, store } = fixture();
    const key = { serverId: scope, tickWindowId: 'cron-1800000000000' };
    query
      .mockResolvedValueOnce([{ id: claimId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    await expect(store.claim(key)).resolves.toBe(claimId);
    expect(query).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        'on conflict (server_id, tick_window_id) where tick_window_id is not null do nothing'
      ),
      [scope, key.tickWindowId]
    );
    await expect(store.claim(key)).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(3);
    expect(query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("status = 'running'"),
      [key.tickWindowId, SIMULATION_RUN_TIMEOUT_MS, scope]
    );
    expect(query.mock.calls[2]?.[0]).toContain('started_at < now()');
    expect(query.mock.calls[2]?.[0]).toContain('server_id = $3::uuid');
  }
);

it('settles only a running claim and converts integer billing units at the database boundary', async () => {
  const { query, store } = fixture();
  query.mockResolvedValueOnce([]);
  await store.finish(claimId, {
    status: 'failed',
    actions: 2,
    reservedSpendUnits: 7,
  });
  expect(query).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("where id = $1::uuid and status = 'running'"),
    [claimId, 'failed', 2, 7]
  );
  expect(query.mock.calls[0]?.[0]).toContain('llm_spend = $4::numeric / 10000');
});

it('propagates storage failures without retrying or reporting an open fence', async () => {
  const { query, store } = fixture();
  const offline = new Error('database unavailable');
  query.mockRejectedValue(offline);
  await expect(store.isStopped(serverId)).rejects.toBe(offline);
  await expect(store.claim({ serverId, tickWindowId: 'cron-1' })).rejects.toBe(
    offline
  );
  expect(query).toHaveBeenCalledTimes(2);
});
