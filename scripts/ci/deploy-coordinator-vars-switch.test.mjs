import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  coordinatorBaseline,
  pin,
  VERSION_BOUND_SWITCHES,
} from '../../apps/deploy-coordinator/scripts/publication-recovery.mjs';
import {
  captureAfter,
  captureBefore,
  captureRestored,
  compareSettings,
  compareTransition,
  settingsPlan,
} from './cf-worker-settings.mjs';
import {
  bindingsFor,
  liveWorker,
} from './cf-worker-settings-transition.fixture.mjs';

// MAIN-FOLLOW-2: the coordinator may publish from the transition's previous
// stage only for an allowlisted plain-text var switch, and a restore must
// bring the previous vars back.
const SWITCH = 'DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED';
const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const WORKER = 'tuturuuu-deploy-coordinator';
const DEP_ID = '33333333-3333-4333-8333-333333333333';
const VER_ID = '44444444-4444-4444-8444-444444444444';
const SHA = 'a'.repeat(40);
const FIXTURE = fileURLToPath(
  new URL(
    './fixtures/cf-worker-parity/deploy-coordinator.json',
    import.meta.url
  )
);
const recorded = coordinatorBaseline();
const plan = settingsPlan(recorded);
const clone = (value) => structuredClone(value);
const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_WORKFLOW_REF:
    'tutur3u/platform/.github/workflows/deploy-coordinator-cloudflare.yaml@refs/heads/main',
  GITHUB_SHA: SHA,
  GITHUB_RUN_ID: '50475522547',
  GITHUB_RUN_ATTEMPT: '1',
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  PREVIOUS_DEPLOYMENT_ID: DEP_ID,
  PREVIOUS_VERSION_ID: VER_ID,
};
const DOMAINS = [
  {
    hostname: 'deploy.tuturuuu.com',
    service: WORKER,
    environment: 'production',
  },
];
const serving = (deployment = DEP_ID, version = VER_ID) => ({
  deployments: [
    { id: deployment, versions: [{ version_id: version, percentage: 100 }] },
  ],
});

/** Fake read-only Cloudflare API for a live coordinator matching `identity`. */
function live(identity, overrides = {}) {
  return liveWorker(identity, {
    domains: DOMAINS,
    deployments: serving(),
    ...overrides,
  });
}
const credentials = (api) => ({
  accountId: ACCOUNT,
  token: 'disposable-fixture',
  fetchImpl: api.fetchImpl,
});
const before = await captureBefore({
  plan,
  ...credentials(live(plan.previous)),
});

/** The recorded baseline with `edit` applied to a copy. */
function baselineWith(edit) {
  const copy = clone(recorded);
  edit(copy);
  return () => copy;
}

test('the recorded MAIN-FOLLOW-2 transition switches only the allowlisted var', () => {
  assert.deepEqual(plan.transition.fields, ['vars']);
  assert.match(plan.transition.decision, /^MAIN-FOLLOW-2:/u);
  assert.deepEqual([...VERSION_BOUND_SWITCHES], [[SWITCH, ['false', 'true']]]);
  assert.equal(plan.previous.vars[SWITCH], 'false');
  assert.equal(plan.target.vars[SWITCH], 'true');
  assert.deepEqual(plan.previous, {
    ...plan.target,
    vars: { ...plan.target.vars, [SWITCH]: 'false' },
  });
  assert.equal(before.stage, 'previous');
  assert.equal(before.transition, plan.transition.decision);
});

test('pin admits the previous stage for the reviewed var switch', () => {
  const pinned = pin(env, before);
  assert.deepEqual(pinned.previous, { deployment: DEP_ID, version: VER_ID });
  assert.equal(pinned.sha, SHA);
  assert.equal(pinned.tag, 'dc-50475522547-1');
});

test('pin still admits a Worker already at the target stage', async () => {
  const target = await captureBefore({
    plan,
    ...credentials(live(plan.target)),
  });
  assert.equal(target.stage, 'target');
  const reject = () => assert.fail('the target stage never reads the baseline');
  assert.deepEqual(pin(env, target, reject).previous, {
    deployment: DEP_ID,
    version: VER_ID,
  });
});

for (const [label, edit] of [
  [
    'a non-vars transition field',
    (copy) => {
      copy.transition.fields = ['vars', 'crons'];
      copy.identity.crons = ['*/5 * * * *'];
    },
  ],
  [
    'another var name',
    (copy) => {
      copy.previousIdentity.vars[SWITCH] = 'true';
      copy.previousIdentity.vars.DEPLOY_COORDINATOR_CI_ENABLED = 'true';
    },
  ],
  [
    'a second changed var',
    (copy) => {
      copy.identity.vars.DEPLOY_COORDINATOR_UPSKII_ENABLED = 'true';
    },
  ],
  [
    'an extra var',
    (copy) => {
      copy.identity.vars.DEPLOY_COORDINATOR_EXTRA = 'true';
    },
  ],
  [
    'a removed var',
    (copy) => {
      delete copy.identity.vars.DEPLOY_COORDINATOR_UPSKII_ENABLED;
    },
  ],
  [
    'the switch in the other direction',
    (copy) => {
      copy.previousIdentity.vars[SWITCH] = 'true';
      copy.identity.vars[SWITCH] = 'false';
    },
  ],
  [
    'a changed secret name',
    (copy) => {
      copy.identity.secrets = copy.identity.secrets.map((name) =>
        name === 'DEPLOY_COORDINATOR_OPERATOR_TOKEN'
          ? 'DEPLOY_COORDINATOR_OPERATOR_TOKEN_2'
          : name
      );
    },
  ],
  [
    'an added Durable Object binding',
    (copy) => {
      copy.transition.fields = ['vars', 'durableObjects'];
      copy.identity.durableObjects.EXTRA = { className: 'DeployEnvironment' };
    },
  ],
  [
    'a vars transition with no switch',
    (copy) => {
      copy.identity.vars[SWITCH] = 'false';
    },
  ],
  [
    'no transition at all',
    (copy) => {
      delete copy.previousIdentity;
      delete copy.transition;
    },
  ],
])
  test(`pin refuses the previous stage for ${label}`, () => {
    assert.throws(
      () => pin(env, before, baselineWith(edit)),
      assert.AssertionError
    );
  });

for (const [label, edit] of [
  ['an extra live secret', (s) => s.secrets.push('OPERATOR_INSTALLED_EXTRA')],
  ['a missing live secret', (s) => s.secrets.pop()],
  ['an extra live var binding', (s) => s.bindings.vars.push('EXTRA_VAR')],
  ['a missing live var binding', (s) => s.bindings.vars.pop()],
  ['no live binding summary', (s) => delete s.bindings],
  ['another transition decision', (s) => (s.transition = 'MAIN-FOLLOW-1')],
  ['a stage that is neither previous nor target', (s) => (s.stage = 'other')],
  ['no stage', (s) => delete s.stage],
  ['two rollback entries', (s) => s.rollback.push(s.rollback[0])],
])
  test(`pin refuses a before snapshot with ${label}`, () => {
    const snapshot = clone(before);
    edit(snapshot);
    assert.throws(() => pin(env, snapshot), assert.AssertionError);
  });

test('an operator-installed extra secret reaches pin, which refuses it', async () => {
  const extra = await captureBefore({
    plan,
    ...credentials(
      live(plan.previous, {
        secrets: [...plan.previous.secrets, 'OPERATOR_INSTALLED_EXTRA'].map(
          (name) => ({ name })
        ),
      })
    ),
  });
  assert.equal(extra.stage, 'previous');
  assert.throws(() => pin(env, extra), assert.AssertionError);
});

for (const [label, overrides] of [
  [
    'a wrong previous version',
    { PREVIOUS_VERSION_ID: '22222222-2222-4222-8222-222222222222' },
  ],
  [
    'a wrong previous deployment',
    { PREVIOUS_DEPLOYMENT_ID: '11111111-1111-4111-8111-111111111111' },
  ],
  ['an empty previous version', { PREVIOUS_VERSION_ID: '' }],
  ['an empty previous deployment', { PREVIOUS_DEPLOYMENT_ID: '' }],
  ['a missing previous version', { PREVIOUS_VERSION_ID: undefined }],
])
  test(`pin refuses ${label}`, () => {
    assert.throws(
      () => pin({ ...env, ...overrides }, before),
      assert.AssertionError
    );
  });

test('the publication may switch only the var, and the restore brings it back', async () => {
  const published = await captureAfter({
    plan,
    ...credentials(live(plan.target)),
  });
  compareTransition(plan, before, published);
  assert.notEqual(published.bindings.varsHash, before.bindings.varsHash);

  const restored = await captureRestored({
    plan,
    before,
    ...credentials(live(plan.previous)),
  });
  assert.equal(restored.stage, 'previous');
  assert.equal(restored.bindings.varsHash, before.bindings.varsHash);
  compareSettings(before, restored);
});

test('a restore that leaves the switch on fails the restored check', async () => {
  await assert.rejects(
    captureRestored({ plan, before, ...credentials(live(plan.target)) }),
    /Worker vars differ: DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED/u
  );
});

test('a restore with any other var drift fails the restored check', async () => {
  const drifted = {
    ...plan.previous,
    vars: { ...plan.previous.vars, DEPLOY_COORDINATOR_CI_ENABLED: 'true' },
  };
  await assert.rejects(
    captureRestored({ plan, before, ...credentials(live(drifted)) }),
    /Worker vars differ: DEPLOY_COORDINATOR_CI_ENABLED/u
  );
});

test('a restored check still compares the target stage when publication started there', async () => {
  const target = await captureBefore({
    plan,
    ...credentials(live(plan.target)),
  });
  const restored = await captureRestored({
    plan,
    before: target,
    ...credentials(live(plan.target)),
  });
  compareSettings(target, restored);
  await assert.rejects(
    captureRestored({
      plan,
      before: target,
      ...credentials(live(plan.previous)),
    }),
    /Worker vars differ/u
  );
});

test('the restored check refuses a before snapshot from another transition or stage', async () => {
  for (const edit of [
    (s) => (s.transition = 'MAIN-FOLLOW-1'),
    (s) => (s.stage = 'other'),
  ]) {
    const snapshot = clone(before);
    edit(snapshot);
    await assert.rejects(
      captureRestored({
        plan,
        before: snapshot,
        ...credentials(live(plan.previous)),
      }),
      assert.AssertionError
    );
  }
});

// The CLI phase the deploy job runs after a restore, end to end in a child.
const CLI = fileURLToPath(new URL('./cf-worker-settings.mjs', import.meta.url));
const directory = mkdtempSync(
  join(tmpdir(), 'deploy-coordinator-vars-switch-')
);
after(() => rmSync(directory, { recursive: true, force: true }));
const preload = join(directory, 'fake-fetch.mjs');
writeFileSync(
  preload,
  `import { readFileSync } from 'node:fs';
const routes = JSON.parse(readFileSync(process.env.FAKE_ROUTES, 'utf8'));
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const key = url.pathname.includes('/workers/services/') ? 'service' : url.pathname.includes('/zones') ? 'zones' : url.pathname.split('/').at(-1);
  const result = routes[key];
  return new Response(JSON.stringify(result === undefined ? { success: false } : { success: true, result }), { status: result === undefined ? 404 : 200, headers: { 'content-type': 'application/json' } });
};
`
);

/** Response bodies for a live coordinator matching `identity`. */
function routes(identity, overrides = {}) {
  return {
    service: { default_environment: { script: { last_deployed_from: 'cf' } } },
    settings: {
      compatibility_date: identity.compatibilityDate,
      compatibility_flags: identity.compatibilityFlags,
      usage_model: 'standard',
      observability: { enabled: true, head_sampling_rate: 0.05 },
      bindings: bindingsFor(identity),
    },
    subdomain: {
      enabled: identity.workersDev,
      previews_enabled: identity.previewUrls,
    },
    schedules: { schedules: [] },
    secrets: identity.secrets.map((name) => ({ name })),
    domains: DOMAINS,
    zones: [],
    deployments: serving(),
    ...overrides,
  };
}

function cli(name, phase, live, ...paths) {
  const file = join(directory, `${name}-routes.json`);
  writeFileSync(file, JSON.stringify(live));
  return spawnSync(
    process.execPath,
    ['--import', preload, CLI, phase, FIXTURE, ...paths],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        PATH: process.env.PATH,
        FAKE_ROUTES: file,
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
        CLOUDFLARE_API_TOKEN: 'disposable-fixture',
      },
    }
  );
}

test('the restored CLI phase proves the switch is off again', () => {
  const beforePath = join(directory, 'before.json');
  const pass = join(directory, 'restored-pass.json');
  const on = join(directory, 'restored-on.json');
  const extra = join(directory, 'restored-extra.json');
  const captured = cli('before', 'before', routes(plan.previous), beforePath);
  assert.equal(captured.status, 0, captured.stderr);
  assert.equal(JSON.parse(readFileSync(beforePath, 'utf8')).stage, 'previous');

  const restored = cli(
    'pass',
    'restored',
    routes(plan.previous),
    beforePath,
    pass
  );
  assert.equal(restored.status, 0, restored.stderr);
  assert.match(
    restored.stdout,
    /restored snapshot verified \(previous identity\)/u
  );

  const stillOn = cli('on', 'restored', routes(plan.target), beforePath, on);
  assert.equal(stillOn.status, 1);
  assert.match(
    stillOn.stderr,
    /restored check failed: Worker vars differ: DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED/u
  );

  // Verification tolerates an operator-installed secret; the comparison with
  // the before snapshot does not.
  const drift = cli(
    'extra',
    'restored',
    routes(plan.previous, {
      secrets: [...plan.previous.secrets, 'OPERATOR_INSTALLED_EXTRA'].map(
        (name) => ({ name })
      ),
    }),
    beforePath,
    extra
  );
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /deployed Worker settings changed \(secrets\)/u);

  // A Durable Object recreated under a new namespace keeps its class name,
  // so only the exact comparison with the before snapshot can see it.
  const recreated = cli(
    'recreated',
    'restored',
    routes(plan.previous, {
      settings: {
        ...routes(plan.previous).settings,
        bindings: bindingsFor(plan.previous).map((binding) =>
          binding.type === 'durable_object_namespace'
            ? { ...binding, namespace_id: 'namespace-recreated' }
            : binding
        ),
      },
    }),
    beforePath,
    join(directory, 'restored-recreated.json')
  );
  assert.equal(recreated.status, 1);
  assert.match(
    recreated.stderr,
    /deployed Worker settings changed \(settingsHash\)/u
  );

  const missing = cli('missing', 'restored', routes(plan.previous), beforePath);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /restored snapshot path is required/u);
});

test('the deploy job checks restored settings with the restored phase', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/deploy-coordinator-cloudflare.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const step = workflow.split(
    '- name: Check restored settings against the saved preimage'
  )[1];
  assert.ok(step);
  const run = step.split('\n').find((line) => line.trim().startsWith('run:'));
  assert.equal(
    run.trim(),
    'run: node scripts/ci/cf-worker-settings.mjs restored scripts/ci/fixtures/cf-worker-parity/deploy-coordinator.json "$RUNNER_TEMP/deploy-coordinator-settings-before.json" "$RUNNER_TEMP/deploy-coordinator-settings-restored.json"'
  );
  assert.equal(workflow.match(/cf-worker-settings\.mjs restored /gu).length, 1);
});

test('the validate job runs these tests before any publication', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/deploy-coordinator-cloudflare.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const step = workflow.split(
    '- name: Test the GitHub Actions client and self-publication gates'
  )[1];
  assert.ok(step);
  const run = step.split('\n').find((line) => line.trim().startsWith('run:'));
  assert.match(
    run,
    /node --test .*scripts\/ci\/deploy-coordinator-vars-switch\.test\.mjs/u
  );
});
