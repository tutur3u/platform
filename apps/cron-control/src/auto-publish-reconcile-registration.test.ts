import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CRON } from './auto-publish-reconcile.test-support';
import {
  CRON_JOBS,
  CRON_TRIGGERS,
  DATABASE_MAINTENANCE_RPCS,
  findJob,
  parseEnabledJobs,
  processorDeadlineMs,
} from './jobs';
import { ALERT_RPC, RECONCILE_JOB } from './processors/auto-publish-reconcile';
import {
  MAX_WORKERS,
  RECONCILE_WORKERS,
  RUN_WALL_MS,
} from './processors/auto-publish-reconcile/catalog';

it('registers a default-off hourly job with a bounded deadline', () => {
  const job = findJob(RECONCILE_JOB)!;
  expect(job).toMatchObject({
    cron: CRON,
    everyMinutes: 60,
    overlap: 'idempotent',
    workerProcessor: RECONCILE_JOB,
  });
  expect(CRON_TRIGGERS).toContain(CRON);
  expect(DATABASE_MAINTENANCE_RPCS[RECONCILE_JOB]).toBe(ALERT_RPC);
  expect(CRON_JOBS.filter((entry) => entry.id === RECONCILE_JOB)).toHaveLength(
    1
  );
  // The run's own wall cap ends it before the lease deadline.
  expect(RUN_WALL_MS).toBeLessThan(processorDeadlineMs(job));
  // Staged transition: admitting the job is a reviewed identity change.
  const config = readFileSync(
    new URL('../cloudflare.config.ts', import.meta.url),
    'utf8'
  );
  const enabled =
    /CRON_CONTROL_ENABLED_JOBS: bindings\.text\(\s*'([^']*)'/u.exec(
      config
    )![1]!;
  expect(parseEnabledJobs(enabled).enabled.has(RECONCILE_JOB)).toBe(false);
  expect(config).not.toContain('AUTO_PUBLISH_RECONCILE');
});

it('matches the automatic serving Workers and their build-info origins', async () => {
  const path = '../../../scripts/ci/serving-workers-apps.mjs';
  const { SERVING_WORKERS } = (await import(
    /* @vite-ignore */ new URL(path, import.meta.url).href
  )) as {
    SERVING_WORKERS: Record<
      string,
      { liveMountGate?: string; origins: string[]; worker: string }
    >;
  };
  expect(
    RECONCILE_WORKERS.map(({ buildInfo, script }) => ({ buildInfo, script }))
  ).toEqual(
    // A gated app is not served until its mount answers, so it would only
    // read as unreadable; it joins once its liveMountGate is removed.
    Object.values(SERVING_WORKERS)
      .filter((app) => !app.liveMountGate)
      .map((app) => ({
        buildInfo: `${app.origins[0]}/api/build-info`,
        script: app.worker,
      }))
  );
  expect(RECONCILE_WORKERS.length).toBeLessThanOrEqual(MAX_WORKERS);
});
