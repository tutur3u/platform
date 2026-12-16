import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  captureAfter,
  captureBefore,
  compareTransition,
  settingsPlan,
} from './cf-worker-settings.mjs';
import {
  BASELINE,
  LIVE,
  bindingsFor,
  liveWorker,
} from './cf-worker-settings-transition.fixture.mjs';

// Dashboard admission and reviewed settings-transition cases.
const credentials = (api) => ({
  accountId: LIVE.accountId,
  token: 'disposable-fixture',
  fetchImpl: api.fetchImpl,
});

const dashboardPlan = settingsPlan(BASELINE);
function dashboardWorker(change = () => {}) {
  const live = {
    settings: {
      bindings: bindingsFor(LIVE),
    },
    service: {
      default_environment: { script: { last_deployed_from: 'dash' } },
    },
    deployments: {
      deployments: [
        {
          id: 'live',
          versions: [
            {
              version_id: BASELINE.dashboardAdmission.versionId,
              percentage: 100,
            },
          ],
        },
      ],
    },
  };
  change(live);
  return liveWorker(LIVE, live);
}

test('same-version dashboard preflight passes with exact fixture settings', async () => {
  const before = await captureBefore({
    plan: dashboardPlan,
    ...credentials(dashboardWorker()),
  });
  assert.deepEqual(before.schedules, [...LIVE.crons].sort());
  assert.equal(
    LIVE.vars.CRON_CONTROL_ENABLED_JOBS,
    'database-cron-history-retention,ai-studio-retention'
  );
  assert.ok(!Object.hasOwn(LIVE.vars, 'CRON_CONTROL_WEB_MODE'));
  assert.equal(BASELINE.identity.vars.CRON_CONTROL_WEB_MODE, 'active');
  assert.equal(LIVE.vars.AI_STUDIO_RETENTION_MODE, 'dry-run');
  assert.deepEqual(LIVE.observability.traces, {
    enabled: false,
    headSamplingRate: 0.05,
    persist: true,
  });
  const after = await captureAfter({
    plan: dashboardPlan,
    ...credentials(liveWorker(BASELINE.identity)),
  });
  compareTransition(dashboardPlan, before, after);
});

test('dashboard cron comparison ignores order on both sides', async () => {
  const unordered = structuredClone(dashboardPlan);
  unordered.target.crons.reverse();
  const api = dashboardWorker((live) => {
    live.schedules = {
      schedules: LIVE.crons.map((cron) => ({ cron })).reverse(),
    };
  });
  await captureBefore({ plan: unordered, ...credentials(api) });
});

for (const [label, change] of [
  [
    'var',
    (live) => {
      live.settings.bindings.find(({ name }) => name === 'WEB_ORIGIN').text =
        'changed';
    },
  ],
  [
    'cron',
    (live) => {
      live.schedules = { schedules: [{ cron: '1 * * * *' }] };
    },
  ],
  [
    'binding type',
    (live) => {
      live.settings.bindings.at(-1).type = 'kv_namespace';
    },
  ],
  [
    'binding name',
    (live) => {
      live.settings.bindings.at(-1).name = 'OTHER';
    },
  ],
  [
    'binding class',
    (live) => {
      live.settings.bindings.at(-1).class_name = 'Other';
    },
  ],
  [
    'version',
    (live) => {
      live.deployments.deployments[0].versions[0].version_id = 'different';
    },
  ],
  [
    'traffic split',
    (live) => {
      live.deployments.deployments[0].versions = [
        { version_id: BASELINE.dashboardAdmission.versionId, percentage: 50 },
        { version_id: 'other', percentage: 50 },
      ];
    },
  ],
  [
    'extra secret',
    (live) => {
      live.secrets = [...BASELINE.identity.secrets, 'EXTRA'].map((name) => ({
        name,
      }));
    },
  ],
  [
    'missing secret binding',
    (live) => {
      live.settings.bindings = live.settings.bindings.filter(
        ({ name }) => name !== 'SUPABASE_URL'
      );
    },
  ],
  [
    'extra secret binding',
    (live) => {
      live.settings.bindings.push({ name: 'EXTRA', type: 'secret_text' });
    },
  ],
  [
    'compatibility date',
    (live) => {
      live.settings.compatibility_date = '2026-01-01';
    },
  ],
  [
    'trace sampling',
    (live) => {
      live.settings.observability = {
        enabled: true,
        head_sampling_rate: 0.05,
        traces: { enabled: false, head_sampling_rate: 1, persist: true },
      };
    },
  ],
]) {
  test(`dashboard admission rejects ${label} drift`, async () => {
    await assert.rejects(
      captureBefore({
        plan: dashboardPlan,
        ...credentials(dashboardWorker(change)),
      })
    );
  });
}

test('unrecorded dashboard deployments fail even with matching settings', async () => {
  await assert.rejects(
    captureBefore({
      plan: { target: BASELINE.identity },
      ...credentials(dashboardWorker()),
    }),
    /no reviewed admission/
  );
});

test('a reviewed compatibility flag transition preserves unrelated settings', async () => {
  const compatibilityPlan = settingsPlan({
    previousIdentity: LIVE,
    identity: { ...LIVE, compatibilityFlags: ['global_fetch_strictly_public'] },
    transition: {
      decision: 'Route apex subrequests through the public Gateway',
      fields: ['compatibilityFlags'],
    },
  });
  const before = await captureBefore({
    plan: compatibilityPlan,
    ...credentials(liveWorker(LIVE)),
  });
  const target = compatibilityPlan.target;
  const after = await captureAfter({
    plan: compatibilityPlan,
    ...credentials(liveWorker(target)),
  });
  compareTransition(compatibilityPlan, before, after);

  const changed = await captureAfter({
    plan: compatibilityPlan,
    ...credentials(
      liveWorker(target, { settings: { usage_model: 'bundled' } })
    ),
  });
  assert.throws(() => compareTransition(compatibilityPlan, before, changed));
  await assert.rejects(
    captureAfter({ plan: compatibilityPlan, ...credentials(liveWorker(LIVE)) }),
    /compatibility flags differ/
  );
});

test('coordinator transition adds only declared reviewed vars or secrets', () => {
  const baseline = JSON.parse(
    readFileSync(
      new URL(
        './fixtures/cf-worker-parity/deploy-coordinator.json',
        import.meta.url
      ),
      'utf8'
    )
  );
  // Verify current deploy-coordinator transition (vars-only, zero new secrets).
  const currentPlan = settingsPlan(baseline);
  compareTransition(
    currentPlan,
    {
      transition: currentPlan.transition.decision,
      stage: 'previous',
      secrets: currentPlan.previous.secrets,
    },
    {
      transition: currentPlan.transition.decision,
      stage: 'target',
      secrets: currentPlan.target.secrets,
    }
  );

  // Verify secret-addition transition rejects unreviewed or dropped secret names.
  const secretPlan = settingsPlan({
    ...baseline,
    previousIdentity: {
      ...baseline.previousIdentity,
      secrets: ['DEPLOY_COORDINATOR_OPERATOR_TOKEN'],
    },
    transition: {
      decision: 'Add recovery read token.',
      fields: ['vars', 'secrets'],
    },
  });
  const before = {
    transition: secretPlan.transition.decision,
    stage: 'previous',
    secrets: secretPlan.previous.secrets,
  };
  const after = {
    transition: secretPlan.transition.decision,
    stage: 'target',
    secrets: secretPlan.target.secrets,
  };
  compareTransition(secretPlan, before, after);
  assert.throws(
    () =>
      compareTransition(secretPlan, before, {
        ...after,
        secrets: [...after.secrets, 'UNREVIEWED'],
      }),
    /only add the reviewed names/
  );
  assert.throws(
    () =>
      compareTransition(secretPlan, before, {
        ...after,
        secrets: after.secrets.slice(1),
      }),
    /only add the reviewed names/
  );
});
