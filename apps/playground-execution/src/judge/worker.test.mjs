import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import '../worker-test-runtime.mjs';

const { default: worker } = await import('./worker.ts');
const { default: staging } = await import('./staging-worker.ts');
const app = fileURLToPath(new URL('../..', import.meta.url));
const IMAGE = `registry.cloudflare.com/${'a'.repeat(32)}/tuturuuu-playground@sha256:${'b'.repeat(64)}`;
const SECRET = 's'.repeat(40);

async function config(environment, extra = {}) {
  const previous = { ...process.env };
  try {
    for (const name of Object.keys(process.env))
      if (/^(?:PLAYGROUND|JUDGE)_/u.test(name)) delete process.env[name];
    Object.assign(process.env, {
      PLAYGROUND_SERVICE: 'judge',
      PLAYGROUND_IMAGE: IMAGE,
      ...(environment ? { PLAYGROUND_DEPLOY_ENV: environment } : {}),
      ...extra,
    });
    const url = new URL('../../cloudflare.config.ts', import.meta.url);
    url.search = `?judge-${environment}-${JSON.stringify(extra)}`;
    return (await import(url.href)).default;
  } finally {
    process.env = previous;
  }
}

test('production has no public address, staging part or operator secret', async () => {
  const { worker: production, containers } = await config();
  assert.equal(production.name, 'tuturuuu-learn-judge');
  assert.equal(production.workersDev, false);
  assert.equal(production.previewUrls, false);
  assert.equal('domains' in production, false);
  assert.equal(production.triggers.length, 1);
  assert.doesNotMatch(JSON.stringify(production), /staging/iu);
  assert.deepEqual(Object.keys(production.env).sort(), [
    'JUDGE_COORDINATOR',
    'JUDGE_ENABLED',
    'JUDGE_MAX_CONCURRENT',
    'JUDGE_MAX_STARTS_PER_UTC_DAY',
    'JUDGE_MAX_STARTS_PER_UTC_MONTH',
    'JUDGE_MONTH_STARTS_ON',
    'JUDGE_RUNNER_TOKEN',
    'JUDGE_SLOT',
  ]);
  assert.equal(containers.length, 1);
  assert.equal(containers[0].images.toolchain.reference, IMAGE);
  assert.equal(containers[0].ssh.enabled, false);
});

test('the deployed limits are the ones the code allows', async () => {
  const { env } = (await config()).worker;
  const value = (name) => JSON.stringify(env[name]);
  assert.match(value('JUDGE_MAX_STARTS_PER_UTC_DAY'), /"1000"/u);
  assert.match(value('JUDGE_MAX_STARTS_PER_UTC_MONTH'), /"7200"/u);
  assert.match(value('JUDGE_MONTH_STARTS_ON'), /"2"/u);
});

test('a deploy is off unless it says exactly true', async () => {
  const value = async (extra) =>
    JSON.stringify((await config(undefined, extra)).worker.env.JUDGE_ENABLED);
  assert.match(await value({}), /"false"/u);
  assert.match(await value({ JUDGE_ENABLED: '1' }), /"false"/u);
  assert.match(await value({ JUDGE_ENABLED: 'true' }), /"true"/u);
});

test('the playground stays the default service', async () => {
  const { worker: playground } = await config(undefined, {
    PLAYGROUND_SERVICE: '',
  });
  assert.equal(playground.name, 'tuturuuu-playground-execution');
  assert.doesNotMatch(JSON.stringify(playground), /judge/iu);
});

test('production answers nothing and its schedule only wakes the runner', async () => {
  for (const path of ['/', '/staging', '/control', '/status'])
    assert.equal(
      (
        await worker.fetch(
          new Request(`https://judge.example${path}`, { method: 'POST' }),
          {}
        )
      ).status,
      404
    );
  let wakes = 0;
  await worker.scheduled(
    {},
    {
      JUDGE_COORDINATOR: {
        getByName: () => ({
          async wake() {
            wakes += 1;
            return {
              mode: 'paused',
              stuck: 0,
              warnings: { day: false, month: false },
            };
          },
        }),
      },
    }
  );
  assert.equal(wakes, 1);
});

test('staging acts only with its secret', async () => {
  const request = (secret, body = { action: 'status' }) =>
    new Request('https://judge.example/staging', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}` },
      body: JSON.stringify(body),
    });
  assert.equal((await staging.fetch(request(SECRET), {})).status, 401);
  const env = { JUDGE_STAGING_SECRET: SECRET };
  assert.equal((await staging.fetch(request('x'.repeat(40)), env)).status, 401);
  assert.equal(
    (await staging.fetch(request(SECRET, { action: 'other' }), env)).status,
    400
  );
});

function bundle(entry) {
  const result = spawnSync(
    'bun',
    [
      'build',
      entry,
      '--target=browser',
      '--format=esm',
      ...['cloudflare:*', 'node:*', '@tuturuuu/*', 'zod'].flatMap((name) => [
        '--external',
        name,
      ]),
    ],
    { cwd: app, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  );
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout;
}

test('the synthetic queue reaches the staging bundle alone', () => {
  const production = bundle('src/judge/worker.ts');
  assert.match(production, /class JudgeSlot\b/u);
  assert.doesNotMatch(
    production,
    /StagingQueue|staging-only|\/staging\b|switchTo|setStartsLeft/u
  );
  assert.match(bundle('src/judge/staging-worker.ts'), /class StagingQueue\b/u);
});
