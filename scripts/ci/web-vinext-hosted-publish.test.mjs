import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertProductionRef,
  assertProtectedEnvironment,
  hostedPublishToken,
  preparePublish,
  publishFamilies,
  readPublishPlan,
  resolveTriggerAdmission,
  selectFamilies,
} from './web-vinext-hosted-publish.mjs';
import { fixtureApp, SHA } from './web-vinext-seal.fixture.mjs';
import { sealFamily } from './web-vinext-seal.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';
import { WEB_SSO_SECRETS } from './web-sso-bindings.mjs';

const RUN = '46406266303';
const DIGEST = 'b'.repeat(64);
const BEFORE = 'c'.repeat(40);

test('publisher accepts only a unique explicit subset of existing families', () => {
  assert.deepEqual(selectFamilies('api-ops, web-rest'), [
    'api-ops',
    'web-rest',
  ]);
  for (const invalid of [
    '',
    'all',
    'gateway',
    '../dashboard',
    'api-core,api-core',
    'web-rest,',
  ]) {
    assert.throws(() => selectFamilies(invalid));
  }
});

function ref(sha) {
  return { ref: 'refs/heads/production', object: { type: 'commit', sha } };
}

test('wrong production SHA fails before downloading an artifact', () => {
  assert.doesNotThrow(() => assertProductionRef(SHA, () => ref(SHA)));
  assert.throws(
    () =>
      preparePublish({
        sha: SHA,
        runId: RUN,
        families: 'dashboard',
        directory: '/unused',
        gh: () => ref(BEFORE),
        verify: () => assert.fail('must not download when the pin differs'),
      }),
    /Release branch production does not resolve/u
  );
});

test('the write pin check rejects a newer ref without passing either credential', () => {
  assert.throws(
    () =>
      assertProductionGitRef(
        SHA,
        (_, args, { env }) => {
          assert.deepEqual(args.slice(-1), ['refs/heads/production']);
          assert.equal(env.GH_TOKEN, undefined);
          assert.equal(env.CLOUDFLARE_API_TOKEN, undefined);
          return `${BEFORE}\trefs/heads/production\n`;
        },
        'production',
        { env: {} }
      ),
    /Production ref changed before write/u
  );
});

test('an unprotected or permissive environment fails admission', () => {
  const protection = {
    name: 'web-vinext-production-publish',
    deployment_branch_policy: {
      custom_branch_policies: true,
      protected_branches: false,
    },
    protection_rules: [{ type: 'branch_policy' }],
  };
  const policies = { branch_policies: [{ name: 'main', type: 'branch' }] };
  const gh =
    (environment, branches) =>
    ([, path]) =>
      path.endsWith('deployment-branch-policies') ? branches : environment;
  assert.doesNotThrow(() =>
    assertProtectedEnvironment(gh(protection, policies))
  );
  assert.throws(() =>
    assertProtectedEnvironment(
      gh({ ...protection, deployment_branch_policy: null }, policies)
    )
  );
  assert.throws(() =>
    assertProtectedEnvironment(
      gh(protection, { branch_policies: [{ name: '*', type: 'branch' }] })
    )
  );
});

test('workflow_run trigger admission resolves exact production builds and skips stale refs', (t) => {
  const f = fixtureApp(t);
  const eventPath = join(f.root, 'event.json');
  writeFileSync(
    eventPath,
    JSON.stringify({
      workflow_run: {
        id: Number(RUN),
        head_branch: 'production',
        display_title: `Web vinext families ${SHA}`,
      },
    })
  );
  const gh =
    (prodSha) =>
    ([, path]) => {
      if (path.endsWith('deployment-branch-policies')) {
        return { branch_policies: [{ name: 'main', type: 'branch' }] };
      }
      if (path.endsWith('environments/web-vinext-production-publish')) {
        return {
          name: 'web-vinext-production-publish',
          deployment_branch_policy: {
            custom_branch_policies: true,
            protected_branches: false,
          },
        };
      }
      if (path.endsWith('git/ref/heads/production')) {
        return ref(prodSha);
      }
      throw new Error(`unexpected gh path: ${path}`);
    };
  const env = {
    GITHUB_EVENT_NAME: 'workflow_run',
    GITHUB_EVENT_PATH: eventPath,
    TRIGGER_HEAD_SHA: SHA,
  };
  const admitted = resolveTriggerAdmission(env, gh(SHA));
  assert.equal(admitted.shouldPublish, true);
  assert.equal(admitted.sha, SHA);
  assert.equal(admitted.runId, RUN);
  assert.equal(
    admitted.families,
    'api-core,api-ops,public-auth,dashboard,dashboard-apps,web-rest'
  );
  const stale = resolveTriggerAdmission(env, gh(BEFORE));
  assert.equal(stale.shouldPublish, false);
});

test('a requested family must exist in the exact verified seal', () => {
  assert.throws(
    () =>
      preparePublish({
        sha: SHA,
        runId: RUN,
        families: 'dashboard',
        directory: '/unused',
        gh: () => ref(SHA),
        verify: (options) => {
          assert.equal(options.requireExactRunHead, true);
          return { families: ['api-core'] };
        },
      }),
    /requested family is missing/u
  );
});

test('publish refuses a seal digest changed after preparation', (t) => {
  const f = fixtureApp(t);
  const directory = join(f.root, 'run');
  const outDir = join(directory, 'sealed', f.family);
  sealFamily({ appDir: f.app, family: f.family, sha: SHA, outDir });
  const options = { directory, sha: SHA, runId: RUN, families: f.family };
  writeFileSync(
    join(directory, 'plan.json'),
    JSON.stringify({
      sha: SHA,
      runId: RUN,
      families: { [f.family]: DIGEST },
    })
  );
  assert.throws(
    () => readPublishPlan(options),
    /Prepared seal digest changed/u
  );
});

function releaseFixture(
  t,
  {
    noOp = false,
    pinWrites,
    observed = SHA,
    smokeFails = false,
    smokeError = null,
    lostResponse = false,
    rollbackParityFails = false,
    checkMounts,
    // These tests exercise the restore mechanics; the GH-446 floor guard has
    // its own suite (web-vinext-rollback-guard.test.mjs).
    rollbackGuard = async () => {},
  } = {}
) {
  const f = fixtureApp(t);
  const directory = join(f.root, 'work');
  mkdirSync(directory);
  const receiptPath = join(f.root, 'receipt.json');
  const target = { family: 'api-core', digest: DIGEST, seal: { sha: SHA } };
  const plan = {
    sha: SHA,
    runId: RUN,
    mainPushObservedAt: '2026-11-30T10:00:00Z',
    targets: [target],
  };
  const candidate = { id: 'candidate' };
  const version = {
    id: 'preimage',
    annotations: {
      'workers/tag': noOp ? DIGEST : '',
      'workers/message': `vinext api-core ${noOp ? SHA : BEFORE}`,
    },
  };
  let current = {
    id: 'baseline',
    versions: [{ version_id: version.id, percentage: 100 }],
  };
  const baseline = { deployment: current, version, sha: noOp ? SHA : BEFORE };
  const traffic = [];
  const parityCalls = [];
  const provider = {
    snapshot: async () => baseline,
    active: async () => current,
    verifyActive: async () => {},
    upload: async () => {
      assert.equal(noOp, false, 'same digest must not upload');
      return candidate;
    },
    parity: async (...args) => {
      const rolledBack = current.annotations?.['workers/message']?.startsWith(
        'hosted vinext rollback '
      );
      parityCalls.push({ args, rolledBack });
      if (rollbackParityFails && rolledBack)
        throw new Error('public settings changed');
    },
    smoke: async (_, __, override) => {
      if (smokeError) throw smokeError;
      if (smokeFails && !override)
        throw new Error('canonical identity differs');
      return [observed];
    },
    assign: async (_, expected, shares, marker, hooks = {}) => {
      assert.equal(noOp, false, 'same digest must not write traffic');
      assert.equal(expected.id, current.id);
      hooks.onSending?.();
      traffic.push(shares);
      current = {
        id: `deployment-${traffic.length}`,
        annotations: { 'workers/message': marker },
        versions: Object.entries(shares).map(([version_id, percentage]) => ({
          version_id,
          percentage,
        })),
      };
      if (lostResponse) throw new Error('deployment timed out after request');
      hooks.onAccepted?.(current.id);
      return current;
    },
  };
  return {
    traffic,
    candidate,
    parityCalls,
    execute: () =>
      publishFamilies(plan, {
        provider,
        directory,
        receiptPath,
        checkPin: () => {},
        pinWrites,
        checkMounts,
        rollbackGuard,
        runIdentity: '123',
      }),
    receipt: () => JSON.parse(readFileSync(receiptPath, 'utf8')),
  };
}

test('an already active exact digest is a verified no-op', async (t) => {
  const f = releaseFixture(t, { noOp: true });
  const receipt = await f.execute();
  assert.deepEqual(f.traffic, []);
  assert.equal(receipt.families['api-core'].status, 'no-op');
  assert.ok(receipt.mainPushToVerifiedSeconds >= 0);
});

test('a failed live smoke restores the captured preimage', async (t) => {
  const f = releaseFixture(t, { smokeFails: true });
  await assert.rejects(f.execute());
  assert.deepEqual(f.traffic, [
    { preimage: 100, candidate: 0 },
    { candidate: 100 },
    { preimage: 100 },
  ]);
  assert.equal(f.receipt().families['api-core'].status, 'rolled-back');
});

test('the receipt names a known failed check and redacts anything else', async (t) => {
  const probe = { path: '/api/build-info', expected: 200, observed: 503 };
  const known = releaseFixture(t, {
    smokeError: Object.assign(new Error('Canonical smoke status differs'), {
      probe: { ...probe, response: 'secret-value' },
    }),
  });
  await assert.rejects(known.execute());
  const evidence = known.receipt().families['api-core'];
  assert.equal(evidence.failurePhase, 'stage-intent');
  assert.equal(evidence.failureCheck, 'smoke-status');
  assert.deepEqual(evidence.failureProbe, probe);
  assert.ok(Number.isFinite(Date.parse(evidence.failedAt)));
  assert.doesNotMatch(JSON.stringify(known.receipt()), /secret-value/u);

  const unknown = releaseFixture(t, {
    smokeError: Object.assign(
      new Error('secret-value in a provider response'),
      { probe }
    ),
  });
  await assert.rejects(unknown.execute());
  const redacted = unknown.receipt();
  assert.equal(redacted.families['api-core'].failureCheck, 'unclassified');
  assert.equal(redacted.families['api-core'].failureProbe, undefined);
  assert.doesNotMatch(JSON.stringify(redacted), /secret-value/u);

  const foreign = releaseFixture(t, {
    smokeError: Object.assign(new Error('Canonical smoke status differs'), {
      probe: { path: '/secret-value', expected: 200, observed: 503 },
    }),
  });
  await assert.rejects(foreign.execute());
  assert.equal(foreign.receipt().families['api-core'].failureProbe, undefined);
  assert.doesNotMatch(JSON.stringify(foreign.receipt()), /secret-value/u);
});

test('rollback parity is checked against the inactive candidate', async (t) => {
  const f = releaseFixture(t, { smokeFails: true });
  await assert.rejects(f.execute());
  const rollbackChecks = f.parityCalls.filter(({ rolledBack }) => rolledBack);
  assert.equal(rollbackChecks.length, 1);
  const [target, before, candidate] = rollbackChecks[0].args;
  assert.equal(target.family, 'api-core');
  assert.equal(before.version.id, 'preimage');
  assert.equal(candidate, f.candidate);
  assert.equal(f.receipt().families['api-core'].status, 'rolled-back');
});

test('a rollback whose parity fails still needs reconciliation', async (t) => {
  const f = releaseFixture(t, { smokeFails: true, rollbackParityFails: true });
  await assert.rejects(f.execute());
  assert.deepEqual(f.traffic.at(-1), { preimage: 100 });
  assert.equal(
    f.receipt().families['api-core'].status,
    'rollback-needs-reconciliation'
  );
});

test('a lost write response never authorizes rollback by matching annotation', async (t) => {
  const f = releaseFixture(t, { lostResponse: true });
  await assert.rejects(f.execute());
  assert.deepEqual(f.traffic, [{ preimage: 100, candidate: 0 }]);
  assert.equal(
    f.receipt().families['api-core'].status,
    'rollback-needs-reconciliation'
  );
});

test('the workflow uses trusted source and a single protected credential step', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/web-vinext-families-publish.yaml',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(workflow, /environment: web-vinext-production-publish/u);
  assert.match(
    workflow,
    /web-vinext-production-publish[\s\S]*cancel-in-progress: false\n {2}queue: max/u
  );

  assert.deepEqual(
    [...workflow.matchAll(/secrets\.([A-Z_]+)/gu)].map((match) => match[1]),
    [
      'VINEXT_HOSTED_PUBLISH_TOKEN',
      'VINEXT_MOUNT_READ_TOKEN',
      'SSO_SAML_TRANSACTION_SECRET',
      'SSO_SIGNER_REQUEST_KEY',
      'SSO_SIGNER_PERMIT_KEY',
      'PARENT_PORTAL_TESTER_IDS',
      'PARENT_PORTAL_TEST_ACCOUNT_IDS',
    ]
  );
  const credentialStep = workflow
    .split('      - name: Stage, prove and publish the approved families')[1]
    ?.split('      - uses:')[0];
  assert.match(
    credentialStep ?? '',
    /VINEXT_HOSTED_PUBLISH_TOKEN[\s\S]+VINEXT_MOUNT_READ_TOKEN[\s\S]+SSO_SIGNER_PERMIT_KEY/u
  );
  // Sent only on request: otherwise a new version keeps its SSO secrets.
  assert.equal(
    workflow.split(
      '\n          VINEXT_SEND_SSO_SECRETS: ${{ inputs.send_sso_secrets || false }}\n'
    ).length,
    3
  );
  assert.match(
    workflow,
    /\n {6}send_sso_secrets:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false\n/u
  );
  for (const name of WEB_SSO_SECRETS)
    assert.ok(
      credentialStep.includes(
        `\n          ${name}: \${{ inputs.send_sso_secrets && secrets.${name} || '' }}\n`
      ),
      name
    );
  assert.match(workflow, /ref: \$\{\{ github\.workflow_sha \}\}/u);
  assert.doesNotMatch(workflow, /id-token:\s*write|pull_request:|\bpush:/u);
  assert.doesNotMatch(
    workflow,
    /github\.actor == 'vhpx'|triggering_actor == 'vhpx'/u
  );
});

test('a request to send the SSO secrets needs both Workers and no restore', () => {
  for (const env of [
    { VINEXT_FAMILIES: 'web-rest' },
    {
      VINEXT_FAMILIES: 'api-core,public-auth',
      VINEXT_ROLLBACK_RUN_ID: '101',
    },
  ])
    assert.throws(
      () =>
        resolveTriggerAdmission(
          {
            GITHUB_EVENT_NAME: 'workflow_dispatch',
            GITHUB_REF: 'refs/heads/main',
            VINEXT_SEND_SSO_SECRETS: 'true',
            ...env,
          },
          () => assert.fail('must not read GitHub first')
        ),
      /requires a manual publish/u
    );
});

test('independent Web release rejects an off-main source SHA before reading CI', () => {
  assert.throws(
    () =>
      resolveTriggerAdmission(
        {
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          GITHUB_REF: 'refs/heads/main',
          VINEXT_INDEPENDENT_RELEASE: 'true',
          VINEXT_SOURCE_SHA: SHA,
          TRIGGER_HEAD_SHA: BEFORE,
        },
        ([, path]) => {
          assert.match(
            path,
            /\/compare\//u,
            'must not read CI before pin check'
          );
          return {
            status: 'diverged',
            ahead_by: 1,
            behind_by: 1,
            total_commits: 1,
            base_commit: { sha: SHA },
            merge_base_commit: { sha: 'd'.repeat(40) },
            commits: [],
            files: [],
          };
        }
      ),
    /not reachable from the dispatched main head/u
  );
});

test('the independent write fence allows the main tip', () => {
  assertProductionGitRef(
    SHA,
    (_, args) => {
      assert.deepEqual(args.slice(-1), ['refs/heads/main']);
      return `${SHA}\trefs/heads/main\n`;
    },
    'main',
    { env: {} }
  );
});

test('the hosted publisher refuses to read credentials outside the trusted Actions context', () => {
  const trusted = {
    GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'github-hosted',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF:
      'tutur3u/platform/.github/workflows/web-vinext-families-publish.yaml@refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    VINEXT_PUBLISH_ENVIRONMENT: 'web-vinext-production-publish',
  };
  for (const credentials of [
    { GITHUB_ACTIONS: undefined },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { GITHUB_REPOSITORY: 'another/repo' },
    { GITHUB_REF: 'refs/heads/untrusted' },
    { VINEXT_PUBLISH_ENVIRONMENT: 'other' },
    {},
  ]) {
    const env = { ...trusted, ...credentials };
    let read = false;
    Object.defineProperty(env, 'VINEXT_HOSTED_PUBLISH_TOKEN', {
      get() {
        read = true;
        return 'fixture';
      },
    });
    assert.throws(() => hostedPublishToken(env, () => ({})));
    assert.equal(read, false);
  }
});

test('mount evidence gates no-op publishes and is rechecked before promotion', async (t) => {
  const noProof = releaseFixture(t, {
    noOp: true,
    checkMounts: async () => {
      throw new Error('missing mount evidence');
    },
  });
  await assert.rejects(noProof.execute());
  assert.deepEqual(noProof.traffic, []);
  let checks = 0;
  const stale = releaseFixture(t, {
    checkMounts: async () => {
      if (++checks === 3)
        throw new Error('serving mount changed before promotion');
    },
  });
  await assert.rejects(stale.execute());
  assert.equal(checks, 3);
  assert.ok(stale.traffic.every((traffic) => traffic.candidate !== 100));
});

test('a failed source check stops before upload', async (t) => {
  const f = releaseFixture(t, {
    pinWrites: () => {
      throw new Error('PIN_GATE');
    },
  });
  await assert.rejects(f.execute(), /PIN_GATE/u);
  assert.deepEqual(f.traffic, []);
  assert.equal(f.receipt().families['api-core'].status, 'preimage-armed');
});

test('independent publication records observed identity and restores on drift', async (t) => {
  const pinWrites = () =>
    new Map([
      [
        BEFORE,
        {
          ok: true,
          source: SHA,
          app: 'web',
          liveBefore: BEFORE,
          claimId: '123',
          digest: '7'.repeat(64),
        },
      ],
    ]);
  const f = releaseFixture(t, { pinWrites });
  const receipt = await f.execute();
  assert.equal(receipt.families['api-core'].pin.liveAfter, SHA);
  const drift = releaseFixture(t, { pinWrites, observed: BEFORE });
  await assert.rejects(
    drift.execute(),
    /A selected family failed its release phase/u
  );
  assert.equal(
    drift.receipt().families['api-core'].failureCheck,
    'live-source-mismatch'
  );
  assert.equal(drift.receipt().families['api-core'].status, 'rolled-back');
});
