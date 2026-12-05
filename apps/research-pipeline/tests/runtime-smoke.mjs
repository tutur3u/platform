import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const [runner, scratchRoot] = process.argv.slice(2);
assert.ok(
  runner && scratchRoot,
  'Pass the installed Cloudflare CLI and a private scratch directory'
);
const scratch = mkdtempSync(join(resolve(scratchRoot), 'research-runtime-'));
const persist = join(scratch, 'state');
const app = dirname(dirname(fileURLToPath(import.meta.url)));
const migrations = resolve(
  app,
  '../../packages/research-cloudflare/migrations'
);
const config = join(scratch, 'runtime.json');
writeFileSync(
  config,
  JSON.stringify({
    name: 'research-pipeline-local-fixture',
    main: join(app, 'tests/runtime-worker.ts'),
    compatibility_date: '2026-10-22',
    send_metrics: false,
    vars: {
      RESEARCH_APP: 'true',
    },
    d1_databases: [
      {
        binding: 'RESEARCH_CONTROL',
        database_name: 'control-local',
        database_id: '00000000-0000-4000-8000-000000000021',
        migrations_dir: join(migrations, 'control'),
      },
      {
        binding: 'RESEARCH_PROJECT_1',
        database_name: 'project-local',
        database_id: '00000000-0000-4000-8000-000000000022',
        migrations_dir: join(migrations, 'project'),
      },
      {
        binding: 'RESEARCH_PROJECT_2',
        database_name: 'project-local-2',
        database_id: '00000000-0000-4000-8000-000000000023',
        migrations_dir: join(migrations, 'project'),
      },
    ],
    r2_buckets: [{ binding: 'RESEARCH_BLOBS', bucket_name: 'fixture-bucket' }],
    workflows: [
      {
        binding: 'RESEARCH_WORKFLOW',
        name: 'fixture-workflow',
        class_name: 'FixtureWorkflow',
      },
    ],
    queues: {
      producers: [{ binding: 'RESEARCH_QUEUE', queue: 'fixture-queue' }],
      consumers: [
        {
          queue: 'fixture-queue',
          max_batch_size: 1,
          max_batch_timeout: 1,
          max_retries: 2,
          max_concurrency: 2,
        },
      ],
    },
  }),
  { mode: 0o600 }
);

let logFd;
let child;
const command = resolve(runner);
const privateEnv = Object.fromEntries(
  ['PATH', 'TMPDIR', 'HOME']
    .filter((key) => process.env[key])
    .map((key) => [key, process.env[key]])
);
const listener = createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const { port } = listener.address();
listener.close();
await once(listener, 'close');
const origin = `http://127.0.0.1:${port}`;

async function read(path, init) {
  const response = await fetch(origin + path, {
    ...init,
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(
    response.ok,
    true,
    `${path} returned ${response.status}: ${await (!response.ok ? response.text() : '')}`
  );
  return response;
}

async function eventually(test, description) {
  let last;
  for (let attempts = 0; attempts < 60; attempts++) {
    if (child?.exitCode !== null)
      throw new Error(`Worker exited during ${description}. See ${scratch}`);
    try {
      const result = await test();
      if (result) return result;
    } catch (error) {
      last = error;
    }
    await delay(500);
  }
  throw new Error(`Timed out at ${description}. See ${scratch}`, {
    cause: last,
  });
}

async function start() {
  child = spawn(
    command,
    [
      'dev',
      '--local',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--persist-to',
      persist,
      '--config',
      config,
    ],
    {
      cwd: app,
      env: privateEnv,
      stdio: ['ignore', logFd, logFd],
    }
  );
  await eventually(async () => (await read('/ready')).ok, 'Worker readiness');
}

async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  }
}

const counters = (state) =>
  Object.fromEntries(
    state.calls.map(({ operation, count }) => [operation, count])
  );
const inspect = async (run) =>
  (await read(`/inspect?id=${run.id}&project=${run.projectId}`)).json();
// Each re-entry of a stopped run must stay stopped, never call its handler,
// call the audit sink once, and leave exactly one fence-trip row.
async function retrip(run, stopped) {
  for (const mode of ['execute', 'abandon']) {
    const trip = await (
      await read(`/trip?id=${run.id}&mode=${mode}`, { method: 'POST' })
    ).json();
    assert.equal(trip.threw, null, `${mode}: a stopped stage threw`);
    assert.equal(trip.handlerCalls, 0, `${mode}: the handler ran`);
    assert.equal(trip.auditCalls, 1, `${mode}: the audit sink was not called`);
    assert.equal(trip.auditRows, 1, `${mode}: fence-trip rows`);
    assert.deepEqual(trip.run, stopped, `${mode}: the stopped run changed`);
  }
}
const done = (run, status) =>
  eventually(async () => {
    const state = await inspect(run);
    return state.run?.status === status ? state : null;
  }, `${run.projectId} ${status}`);

try {
  logFd = openSync(join(scratch, 'worker.log'), 'a', 0o600);
  for (const db of [
    'RESEARCH_CONTROL',
    'RESEARCH_PROJECT_1',
    'RESEARCH_PROJECT_2',
  ]) {
    const result = spawnSync(
      command,
      [
        'd1',
        'migrations',
        'apply',
        db,
        '--local',
        '--persist-to',
        persist,
        '--config',
        config,
      ],
      {
        cwd: app,
        env: privateEnv,
        stdio: ['ignore', logFd, logFd],
        timeout: 30_000,
      }
    );
    assert.equal(
      result.status,
      0,
      `Local migration for ${db} failed. See ${scratch}`
    );
  }
  await start();
  const completed = await (
    await read('/seed?project=complete', { method: 'POST' })
  ).json();
  const finished = await done(completed, 'completed');
  assert.deepEqual(counters(finished), { embed: 1, extract: 1, upsert: 1 });
  assert.deepEqual(finished.deliveries, { queue_count: 1, workflow_count: 1 });
  assert.equal(finished.permits.length, 12);
  assert.equal(finished.facts.items.length, 1);
  assert.deepEqual(finished.edges.items[0].spans[0], {
    fileId: 'fixture-document',
    page: 2,
    start: 0,
    end: 16,
  });

  // Use a second database mapping only for this synthetic fixture.
  const stopped = await (
    await read('/seed?project=stopped', { method: 'POST' })
  ).json();
  const stoppedState = await done(stopped, 'stopped');
  assert.deepEqual(counters(stoppedState), { embed: 2, extract: 2, upsert: 1 });
  assert.equal(stoppedState.facts.items.length, 0);
  assert.equal(stoppedState.fence.enabled, false);
  assert.equal(
    stoppedState.permits.some(({ operation }) => operation === 'vector-upsert'),
    false
  );
  assert.equal(stoppedState.auditRows, 1);
  assert.equal(finished.auditRows, 0);
  await retrip(stopped, stoppedState.run);
  await stop();
  await start();
  await retrip(stopped, stoppedState.run);
  await read(`/redeliver?id=${completed.id}`, { method: 'POST' });
  await read(`/redeliver?id=${stopped.id}`, { method: 'POST' });
  await delay(2500);
  const recovered = await inspect(stopped);
  assert.equal(recovered.run.status, 'stopped');
  assert.deepEqual(counters(recovered), { embed: 2, extract: 2, upsert: 1 });
  assert.equal(recovered.auditRows, 1);
  assert.deepEqual((await inspect(completed)).deliveries, {
    queue_count: 1,
    workflow_count: 1,
  });
  process.stdout.write(
    `Local D1, R2, Queues and Workflows migration/restart proof passed, with 4 fence re-entries recording one audit row. State and logs: ${scratch}\n`
  );
} finally {
  await stop();
  if (logFd !== undefined) closeSync(logFd);
}
