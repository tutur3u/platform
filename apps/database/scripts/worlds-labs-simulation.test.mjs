import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createSimulationScheduler } from '../../worlds/src/labs-simulation/simulation-scheduler.ts';
import { createPostgresSimulationStore } from '../../worlds/src/labs-simulation/simulation-store.ts';

const SERVER_A = '10000000-0000-4000-8000-000000000001';
const SERVER_B = '10000000-0000-4000-8000-000000000002';
const SERVER_C = '10000000-0000-4000-8000-000000000003';
const SERVER_D = '10000000-0000-4000-8000-000000000004';
const SCHEDULED = 1_790_000_000_000;
const WINDOW = `cron-${SCHEDULED}`;
const LIMITS = {
  maxServersPerRun: 2,
  maxActionsPerServer: 1,
  maxLlmSpendPerTick: 7,
  maxRetries: 1,
};

let db;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create schema auth;
    create schema private;
    create table auth.users (id uuid primary key);
    create role anon;
    create role authenticated;
    create role authenticator;
    create role service_role bypassrls;
  `);
  for (const migration of [
    '20261129030000_create_worlds_labs_core.sql',
    '20261129030001_create_worlds_labs_simulation.sql',
  ]) {
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${migration}`, import.meta.url),
        'utf8'
      )
    );
  }
});

after(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    reset role;
    delete from private.worlds_labs_simulation_ticks;
    delete from private.worlds_labs_stop_fences;
    delete from private.worlds_labs_servers;
    set role service_role;
  `);
});

const query = async (sql, values) => (await db.query(sql, values)).rows;
const store = () => createPostgresSimulationStore(query);
const run = (planAction, scheduledTime = SCHEDULED) =>
  createSimulationScheduler({ store: store(), planAction, limits: LIMITS }).run(
    `cron-${scheduledTime}`
  );

async function addServer(id, { enabled = true, optIn = true } = {}) {
  await query(
    'insert into private.worlds_labs_servers (id, name, slug, enabled, settings) values ($1::uuid, $1::uuid::text, $1::uuid::text, $2, $3)',
    [id, enabled, JSON.stringify({ simulationCronEnabled: optIn })]
  );
}

async function setFence(serverId, stopped) {
  await query(
    `insert into private.worlds_labs_stop_fences (server_id, stopped)
     values ($1, $2) on conflict (server_id) do update set stopped = excluded.stopped`,
    [serverId, stopped]
  );
}

const ledger = () =>
  query(`select server_id, tick_window_id, status, actions_count,
    llm_spend::text as spend, error
    from private.worlds_labs_simulation_ticks
    order by tick_window_id, server_id nulls first`);

test('deduplicates simultaneous cron deliveries and stores exact reserved spend', async () => {
  await addServer(SERVER_A);
  await setFence(null, false);
  await setFence(SERVER_A, false);
  let dispatches = 0;
  const plan = async () => ({
    kind: 'llm',
    maxSpendUnits: 7,
    async execute() {
      dispatches++;
    },
  });

  const results = await Promise.all([run(plan), run(plan)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [
    'completed',
    'skipped',
  ]);
  assert.equal(dispatches, 1);
  assert.deepEqual(
    await ledger(),
    [null, SERVER_A].map((server_id) => ({
      server_id,
      tick_window_id: WINDOW,
      status: 'completed',
      actions_count: 1,
      spend: '0.0007',
      error: null,
    }))
  );
});

test('closes only stale running claims in the redelivered window and never resumes them', async () => {
  await addServer(SERVER_A);
  await addServer(SERVER_B);
  await addServer(SERVER_C);
  await query(
    `insert into private.worlds_labs_simulation_ticks (server_id, tick_window_id, started_at, status)
     values
       (null, $1, now() - interval '10 minutes', 'running'),
       ($2, $1, now() - interval '10 minutes', 'running'),
       ($3, $1, now() - interval '1 minute', 'running'),
       ($4, $1, now() - interval '10 minutes', 'completed'),
       (null, 'earlier-window', now() - interval '10 minutes', 'running')`,
    [WINDOW, SERVER_A, SERVER_B, SERVER_C]
  );

  const result = await run(async () =>
    assert.fail('Redelivery must never plan work')
  );
  assert.deepEqual(result, {
    status: 'skipped',
    actions: 0,
    reservedSpendUnits: 0,
    ticks: [],
  });
  assert.deepEqual(
    (await ledger()).map(({ server_id, tick_window_id, status, error }) => [
      server_id,
      tick_window_id,
      status,
      error,
    ]),
    [
      [null, WINDOW, 'failed', 'interrupted'],
      [SERVER_A, WINDOW, 'failed', 'interrupted'],
      [SERVER_B, WINDOW, 'running', null],
      [SERVER_C, WINDOW, 'completed', null],
      [null, 'earlier-window', 'running', null],
    ]
  );
});

test('requires a persisted open global fence and an open fence for each server', async () => {
  await addServer(SERVER_A);
  await addServer(SERVER_B);
  await setFence(SERVER_B, false);
  const dispatches = [];
  const plan = async ({ serverId }) => ({
    kind: 'local',
    async execute() {
      dispatches.push(serverId);
    },
  });

  assert.equal((await run(plan)).status, 'stopped');
  await setFence(null, false);
  const result = await run(plan, SCHEDULED + 60_000);

  assert.deepEqual(dispatches, [SERVER_B]);
  assert.deepEqual(
    result.ticks.map(({ serverId, status }) => [serverId, status]),
    [[SERVER_B, 'completed']]
  );
});

test('honors a durable stop written during planning before dispatching billable work', async () => {
  await addServer(SERVER_A);
  await setFence(null, false);
  await setFence(SERVER_A, false);
  let dispatches = 0;
  const result = await run(async () => {
    await setFence(null, true);
    return {
      kind: 'llm',
      maxSpendUnits: 7,
      async execute() {
        dispatches++;
      },
    };
  });

  assert.equal(dispatches, 0);
  assert.deepEqual(result, {
    status: 'stopped',
    actions: 0,
    reservedSpendUnits: 0,
    ticks: [
      {
        serverId: SERVER_A,
        status: 'stopped',
        actions: 0,
        reservedSpendUnits: 0,
      },
    ],
  });
  assert.deepEqual(
    (await ledger()).map(({ status, spend }) => [status, spend]),
    [
      ['stopped', '0.0000'],
      ['stopped', '0.0000'],
    ]
  );
});

test('keeps a failed dispatch reservation charged against later servers in the same window', async () => {
  for (const serverId of [SERVER_A, SERVER_B]) {
    await addServer(serverId);
    await setFence(serverId, false);
  }
  await setFence(null, false);
  const dispatches = [];
  const plan = async ({ serverId }) => ({
    kind: 'llm',
    maxSpendUnits: 7,
    async execute() {
      dispatches.push(serverId);
      throw new Error('Synthetic provider response lost');
    },
  });

  const result = await run(plan);
  assert.deepEqual(dispatches, [SERVER_A]);
  assert.equal(result.status, 'failed');
  assert.deepEqual(
    (await ledger()).map(({ server_id, status, actions_count, spend }) => [
      server_id,
      status,
      actions_count,
      spend,
    ]),
    [
      [null, 'failed', 1, '0.0007'],
      [SERVER_A, 'failed', 1, '0.0007'],
      [SERVER_B, 'skipped', 0, '0.0000'],
    ]
  );
});

test('selects only enabled, unfenced servers with a JSON boolean opt-in before applying the cap', async () => {
  await addServer(SERVER_A, { optIn: 'true' });
  await addServer(SERVER_B, { enabled: false });
  await addServer(SERVER_D);
  await addServer(SERVER_C);
  await setFence(null, false);
  await setFence(SERVER_C, false);
  await setFence(SERVER_D, false);

  assert.deepEqual(await store().listServers(1), [SERVER_C]);
  assert.deepEqual(await store().listServers(2), [SERVER_C, SERVER_D]);

  // A stopped server ahead of SERVER_D in id order does not consume the cap.
  await setFence(SERVER_C, true);
  assert.deepEqual(await store().listServers(1), [SERVER_D]);
});

test('preserves the first terminal ledger record when a late finisher reports success', async () => {
  await addServer(SERVER_A);
  const first = store();
  const claimId = await first.claim({
    serverId: SERVER_A,
    tickWindowId: WINDOW,
  });
  assert.ok(claimId);
  await first.finish(claimId, {
    status: 'failed',
    actions: 1,
    reservedSpendUnits: 7,
  });
  await store().finish(claimId, {
    status: 'completed',
    actions: 0,
    reservedSpendUnits: 0,
  });

  assert.deepEqual(await ledger(), [
    {
      server_id: SERVER_A,
      tick_window_id: WINDOW,
      status: 'failed',
      actions_count: 1,
      spend: '0.0007',
      error: null,
    },
  ]);
});
