import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { assertCronSet } from '../../apps/cron-control/scripts/assert-cron-set.mjs';

const LIVE_ORDER = [
  '* * * * *',
  '0 */12 * * *',
  '0 */6 * * *',
  '0 6 * * *',
  '*/10 * * * *',
  '*/15 * * * *',
  '17 3 * * *',
  '*/30 * * * *',
  '*/5 * * * *',
  // AI-PURGE-SCHEDULE-1 (02:43 GMT+7), live since the 4b837f09e1 publication.
  '43 19 * * *',
];
// MEET-ATTENDANCE-RETENTION-1 added one daily trigger (01:17 GMT+7); it is
// live, and the current transition does not change the schedules.
const TARGET_ORDER = [...LIVE_ORDER, '17 18 * * *'];
const app = new URL('../../apps/cron-control/', import.meta.url);
const cfPackage = pathToFileURL(
  realpathSync(new URL('node_modules/cf/package.json', app))
);
const { InputConfigSchema, convertToWranglerConfig } = await import(
  new URL('../@cloudflare/config/dist/index.mjs', cfPackage).href
).then((configApi) => ({
  ...configApi,
  InputConfigSchema: configApi.CloudflareConfigSchema,
}));
const { default: config } = await import(new URL('cloudflare.config.ts', app));
const resolved =
  typeof config === 'function'
    ? await config({ mode: 'production', isPreview: false })
    : config;
const validated = InputConfigSchema.parse(resolved);
const emitted = convertToWranglerConfig(validated);
const baseline = JSON.parse(
  readFileSync(
    new URL('./fixtures/cf-worker-parity/cron-control.json', import.meta.url),
    'utf8'
  )
);

// Expose the installed private helper in memory; its implementation and imports
// remain unchanged, and no installed file or network resource is modified.
async function installedCfDiff() {
  const url = new URL('dist/secrets-file-description-Dfpi3ii8.mjs', cfPackage);
  url.searchParams.set('cron-diff-test', randomUUID());
  const hook = registerHooks({
    load(specifier, context, nextLoad) {
      const loaded = nextLoad(specifier, context);
      return specifier === url.href
        ? {
            ...loaded,
            source: `${loaded.source}\nexport { Jh as getRemoteConfigDiff };\n`,
          }
        : loaded;
    },
  });
  try {
    return (await import(url.href)).getRemoteConfigDiff;
  } finally {
    hook.deregister();
  }
}

test('Cron Control passes cf schema and emits the exact reviewed cron set and count', () => {
  assertCronSet(
    resolved.worker.triggers.map(({ schedule }) => schedule),
    TARGET_ORDER
  );
  assertCronSet(emitted.triggers.crons, TARGET_ORDER);
  assertCronSet(emitted.triggers.crons, baseline.identity.crons);
  assertCronSet(baseline.previousIdentity.crons, TARGET_ORDER);
  assert.deepEqual(baseline.transition.fields, ['vars']);
  assert.deepEqual(
    baseline.previousIdentity.compatibilityFlags,
    baseline.identity.compatibilityFlags
  );
  assert.deepEqual(baseline.identity.vars, {
    ...baseline.previousIdentity.vars,
    CRON_CONTROL_ENABLED_JOBS: [
      baseline.previousIdentity.vars.CRON_CONTROL_ENABLED_JOBS,
      'pay-products',
      'infrastructure-sync-trust-cache',
    ].join(','),
  });
  assert.equal(baseline.previousIdentity.vars.FORMS_UPLOAD_CLEANUP_MODE, 'off');
  assert.deepEqual(
    baseline.previousIdentity.services,
    baseline.identity.services
  );
  assert.deepEqual(baseline.identity.services, {
    MEET_ATTENDANCE_ERASURE: {
      entrypoint: 'AttendanceErasure',
      service: 'tuturuuu-meet-realtime',
    },
  });
  assert.deepEqual(emitted.services, [
    {
      binding: 'MEET_ATTENDANCE_ERASURE',
      service: 'tuturuuu-meet-realtime',
      entrypoint: 'AttendanceErasure',
    },
  ]);
  assert.deepEqual(
    emitted.compatibility_flags,
    baseline.identity.compatibilityFlags
  );
  assert.equal(validated.worker.env.CRON_LEDGER.worker, validated.worker.name);
  assert.deepEqual(emitted.durable_objects.bindings, [
    { name: 'CRON_LEDGER', class_name: 'CronLedger' },
  ]);
});

test('same-Worker omission preserves cross-Worker Durable Object targets', () => {
  const foreign = structuredClone(validated);
  foreign.worker.env.CRON_LEDGER.worker = 'another-worker';
  const converted = convertToWranglerConfig(InputConfigSchema.parse(foreign));
  assert.equal(
    converted.durable_objects.bindings[0].script_name,
    'another-worker'
  );
});

test('installed cf reports no drift against the reviewed target settings', async () => {
  const { c: resolveBuildOutputWorkerConfig } = await import(
    new URL('dist/build-Bd92GCY7.mjs', cfPackage).href
  );
  const { entrypoint: _entrypoint, ...builtWorker } = validated.worker;
  const { wranglerConfig: local } = resolveBuildOutputWorkerConfig(
    {
      config: builtWorker,
      configPath: new URL('worker.config.json', app).pathname,
    },
    {
      settings: { accountId: validated.accountId },
      buildContext: { mode: 'production', isPreview: false },
    }
  );
  const remote = {
    ...structuredClone(local),
    compatibility_date: baseline.identity.compatibilityDate,
    compatibility_flags: baseline.identity.compatibilityFlags,
    vars: baseline.identity.vars,
    triggers: { crons: TARGET_ORDER },
    durable_objects: {
      bindings: [{ name: 'CRON_LEDGER', class_name: 'CronLedger' }],
    },
    services: Object.entries(baseline.identity.services).map(
      ([binding, { service, entrypoint }]) => ({ binding, service, entrypoint })
    ),
    observability: {
      enabled: true,
      head_sampling_rate: 0.05,
      logs: { enabled: true, head_sampling_rate: 0.05, invocation_logs: true },
      traces: { enabled: false, head_sampling_rate: 0.05, persist: true },
    },
  };
  const diff = await installedCfDiff();
  const admitted = diff(remote, local);
  assert.equal(admitted.diff, null, admitted.diff?.toString());
  assert.equal(admitted.nonDestructive, true);
  // The recorded live identity differs only by the reviewed transition.
  const live = {
    ...structuredClone(remote),
    vars: baseline.previousIdentity.vars,
    compatibility_flags: baseline.previousIdentity.compatibilityFlags,
  };
  assert.notEqual(diff(live, local).diff, null);
  const unpatched = structuredClone(local);
  unpatched.durable_objects.bindings[0].script_name = validated.worker.name;
  assert.equal(diff(remote, unpatched).nonDestructive, false);
  const foreign = structuredClone(local);
  foreign.durable_objects.bindings[0].script_name = 'another-worker';
  assert.equal(diff(remote, foreign).nonDestructive, false);
});

test('Cron Control transition.decision names every enabled-job delta between previousIdentity and identity', () => {
  const prevJobs = new Set(
    baseline.previousIdentity.vars.CRON_CONTROL_ENABLED_JOBS.split(',').filter(
      Boolean
    )
  );
  const nextJobs = new Set(
    baseline.identity.vars.CRON_CONTROL_ENABLED_JOBS.split(',').filter(Boolean)
  );
  const delta = [
    ...[...nextJobs].filter((id) => !prevJobs.has(id)),
    ...[...prevJobs].filter((id) => !nextJobs.has(id)),
  ];
  assert.ok(
    delta.length > 0,
    'CRON_CONTROL_ENABLED_JOBS transition must have a non-empty delta'
  );
  for (const jobId of delta) {
    assert.ok(
      baseline.transition.decision.includes(jobId),
      `transition.decision must name changed job "${jobId}" (advance previousIdentity and update transition.decision together when changing identity)`
    );
  }
});
