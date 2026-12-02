import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertSha,
  verifySealedFamily,
} from './web-vinext-sealed-artifact.mjs';
import { ghCli, verifyProvenance } from './web-vinext-sealed-provenance.mjs';
import {
  cloudflareProvider,
  matchesDigest,
  smokeStatusProbe,
  VINEXT_FAMILIES,
} from './web-vinext-hosted-provider.mjs';

export const ENVIRONMENT = 'web-vinext-production-publish';
const REPO = 'repos/tutur3u/platform';
const FAMILY_IDS = new Set(VINEXT_FAMILIES);

export function selectFamilies(input) {
  const names = String(input ?? '')
    .split(',')
    .map((name) => name.trim());
  assert.ok(
    names.every((name) => FAMILY_IDS.has(name)),
    'Provide a nonempty comma-separated allowlist of Vinext families'
  );
  assert.equal(
    new Set(names).size,
    names.length,
    'Duplicate family in allowlist'
  );
  return names;
}

export function assertProductionRef(sha, gh = ghCli) {
  assertSha(sha);
  const ref = gh(['api', `${REPO}/git/ref/heads/production`]);
  assert.ok(
    ref.ref === 'refs/heads/production' &&
      ref.object?.type === 'commit' &&
      ref.object.sha === sha,
    'Production ref does not resolve to the exact requested commit'
  );
}

export function assertProtectedEnvironment(gh = ghCli) {
  const api = `${REPO}/environments/${ENVIRONMENT}`;
  const env = gh(['api', api]);
  const policy = env.deployment_branch_policy;
  assert.ok(
    env.name === ENVIRONMENT &&
      policy?.custom_branch_policies === true &&
      policy.protected_branches === false,
    'Publish environment requires a main-only custom branch policy'
  );
  const policies = gh(['api', `${api}/deployment-branch-policies`]);
  assert.deepEqual(
    policies.branch_policies?.map(
      ({ name, type }) => `${type ?? 'branch'}:${name}`
    ),
    ['branch:main'],
    'Publish environment must admit only main'
  );
}

export function resolveTriggerAdmission(env, gh = ghCli) {
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const sha = env.VINEXT_PRODUCTION_SHA;
    const runId = env.VINEXT_SEAL_RUN_ID;
    const families = selectFamilies(env.VINEXT_FAMILIES).join(',');
    admitPublish({ sha, runId, families, gh });
    return { shouldPublish: true, sha, runId, families };
  }
  assert.equal(
    env.GITHUB_EVENT_NAME,
    'workflow_run',
    'Unsupported publish trigger event'
  );
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const workflowRun = event?.workflow_run;
  const runId = String(workflowRun?.id ?? '');
  assert.match(runId, /^[1-9]\d{0,19}$/u, 'Invalid upstream seal run ID');
  const match = /^Web vinext families ([0-9a-f]{40})$/u.exec(
    workflowRun?.display_title ?? ''
  );
  assert.ok(match, 'Upstream seal run title does not name a 40-hex commit');
  const sha = match[1];
  if (workflowRun?.head_branch === 'production') {
    assert.equal(
      sha,
      env.TRIGGER_HEAD_SHA,
      'Production seal title does not match verified trigger SHA'
    );
  }
  assertProtectedEnvironment(gh);
  const ref = gh(['api', `${REPO}/git/ref/heads/production`]);
  assert.ok(
    ref.ref === 'refs/heads/production' && ref.object?.type === 'commit',
    'Production ref did not resolve to a commit'
  );
  if (ref.object.sha !== sha) {
    return { shouldPublish: false, sha, runId, families: '' };
  }
  const families = VINEXT_FAMILIES.join(',');
  admitPublish({ sha, runId, families, gh });
  return { shouldPublish: true, sha, runId, families };
}

export function admitPublish({ sha, runId, families, gh = ghCli }) {
  selectFamilies(families);
  assert.match(runId ?? '', /^[1-9]\d{0,19}$/u, 'Invalid seal run ID');
  assertProtectedEnvironment(gh);
  assertProductionRef(sha, gh);
}

export function preparePublish({
  sha,
  runId,
  families,
  directory,
  gh = ghCli,
  verify = verifyProvenance,
}) {
  const selected = selectFamilies(families);
  assertProductionRef(sha, gh);
  const { families: available, receipt } = verify({
    runId,
    sha,
    outDir: directory,
    requireExactRunHead: true,
    gh,
  });
  assert.ok(
    selected.every((name) => available.includes(name)),
    'A requested family is missing from the attested receipt'
  );
  const landedRuns = gh([
    'api',
    `${REPO}/actions/workflows/ci-register.yaml/runs?event=push&branch=main&head_sha=${sha}&per_page=10`,
  ]);
  const mainPushObservedAt =
    landedRuns.workflow_runs
      ?.filter(
        (run) =>
          run.head_sha === sha &&
          run.head_branch === 'main' &&
          run.event === 'push'
      )
      .map((run) => run.created_at)
      .filter((date) => Number.isFinite(Date.parse(date)))
      .sort()[0] ?? null;
  const plan = {
    sha,
    runId,
    mainPushObservedAt,
    families: Object.fromEntries(
      selected.map((name) => [name, receipt.families[name].sealSha256])
    ),
  };
  writeFileSync(join(directory, 'plan.json'), JSON.stringify(plan), {
    mode: 0o600,
  });
  return plan;
}

function now() {
  return new Date().toISOString();
}

// Fixed messages only: provider text and assertion values stay out of receipts.
const FAILURE_CHECKS = new Map([
  ['Another deployment took effect', 'deployment-foreign'],
  ['Provider traffic readback differs', 'deployment-shares'],
  ['Deployment readback did not settle', 'deployment-readback'],
  ['Another version was uploaded', 'parity-latest-version'],
  [
    'Cannot verify secret inheritance from the inactive latest version',
    'secret-inheritance',
  ],
  ['Public settings changed', 'parity-settings'],
  ['Non-versioned settings changed', 'parity-script-settings'],
  ['Canonical smoke status differs', 'smoke-status'],
  ['Canonical route changed family', 'smoke-family'],
  ['Canonical smoke saw an unexpected build identity', 'smoke-identity'],
  [
    'Canonical identity failed to reach the sealed SHA within the probe budget',
    'smoke-propagation',
  ],
  ['Cloudflare request failed', 'provider-request'],
  ['Production ref changed before write', 'production-ref'],
]);

async function allOrFail(states, action) {
  const results = await Promise.allSettled(
    states.map(async (state) => {
      try {
        await action(state);
      } catch (error) {
        state.evidence.failurePhase = state.evidence.status;
        const check = FAILURE_CHECKS.get(error?.message) ?? 'unclassified';
        state.evidence.failureCheck = check;
        if (check === 'smoke-status') {
          const probe = smokeStatusProbe(state.target.family, error.probe);
          if (probe) state.evidence.failureProbe = probe;
        }
        state.evidence.failedAt = now();
        throw error;
      }
    })
  );
  if (results.some(({ status }) => status === 'rejected')) {
    throw new Error('A selected family failed its release phase');
  }
}

/** All targets must pass staged smoke before any production traffic moves. */
export async function publishFamilies(
  plan,
  { provider, directory, receiptPath, checkPin, runIdentity }
) {
  const receipt = {
    sha: plan.sha,
    sealRunId: plan.runId,
    mainPushObservedAt: plan.mainPushObservedAt,
    runIdentity,
    startedAt: now(),
    families: {},
  };
  function save() {
    const scratch = receiptPath + '.next';
    writeFileSync(scratch, JSON.stringify(receipt, null, 2) + '\n', {
      mode: 0o600,
    });
    renameSync(scratch, receiptPath);
  }
  const states = plan.targets.map((target) => {
    const evidence = { sealSha256: target.digest, status: 'pending' };
    receipt.families[target.family] = evidence;
    return { target, evidence };
  });
  function status(state, value) {
    state.evidence.status = value;
    save();
  }
  const mark = (state, phase) =>
    `hosted vinext ${phase} ${runIdentity} ${state.target.family} ${plan.sha}`;
  const atVersion = (id) => ({ [id]: 100 });
  const stageShares = (state) => ({
    [state.before.version.id]: 100,
    [state.candidate.id]: 0,
  });
  async function change(state, phase, expected, versions) {
    state.intents ??= [];
    const intent = {};
    state.intents.push(intent);
    return provider.assign(
      state.target,
      expected,
      versions,
      mark(state, phase),
      {
        onSending() {
          intent.sent = true;
          status(state, phase + '-intent');
        },
        onAccepted(id) {
          intent.id = id;
          state.evidence[phase + 'Deployment'] = id;
          save();
        },
      }
    );
  }
  async function restore(state) {
    const writes = state.intents?.filter(({ sent }) => sent) ?? [];
    if (writes.length === 0) return;
    if (writes.some(({ id }) => !id)) {
      status(state, 'rollback-needs-reconciliation');
      return;
    }
    try {
      const current = await provider.active(state.target.family);
      assert.equal(
        current.id,
        writes.at(-1).id,
        'Latest write has not converged or another deployment is active'
      );
      assert.ok(
        current.versions.every(
          ({ version_id }) =>
            version_id === state.before.version.id ||
            version_id === state.candidate.id
        ),
        'Active versions differ from this run'
      );
      const rollback = await provider.assign(
        state.target,
        current,
        atVersion(state.before.version.id),
        mark(state, 'rollback'),
        { rollback: true }
      );
      state.evidence.rollbackDeployment = rollback.id;
      // The inactive candidate stays the latest upload after a rollback.
      await provider.parity(state.target, state.before, state.candidate);
      status(state, 'rolled-back');
    } catch {
      status(state, 'rollback-needs-reconciliation');
    }
  }
  save();
  try {
    await allOrFail(states, async (state) => {
      status(state, 'reading-preimage');
      const before = await provider.snapshot(state.target);
      state.before = before;
      state.evidence.preimage = {
        version: before.version.id,
        deployment: before.deployment.id,
      };
      if (matchesDigest(state.target, before.version)) {
        await provider.verifyActive(
          state.target,
          before.deployment,
          before.version,
          before
        );
        await provider.smoke(state.target, before.sha);
        state.evidence.verifiedAt = now();
        status(state, 'no-op');
        return;
      }
      assert.notEqual(
        before.sha,
        plan.sha,
        'The requested SHA already serves with a different or absent seal digest'
      );
      status(state, 'preimage-armed');
    });
    const writes = states.filter(({ evidence }) => evidence.status !== 'no-op');
    checkPin();
    await allOrFail(writes, async (state) => {
      status(state, 'uploading');
      const folder = join(directory, state.target.family);
      mkdirSync(folder, { mode: 0o700 });
      state.candidate = await provider.upload(
        state.target,
        state.before,
        folder
      );
      state.evidence.candidateVersion = state.candidate.id;
      status(state, 'uploaded');
    });
    checkPin();
    await allOrFail(writes, async (state) => {
      const stage = await change(
        state,
        'stage',
        state.before.deployment,
        stageShares(state)
      );
      await provider.parity(state.target, state.before, state.candidate);
      await provider.smoke(state.target, state.before.sha, state.candidate);
      state.stage = stage;
      status(state, 'staged-and-verified');
    });
    checkPin();
    await allOrFail(writes, async (state) => {
      await provider.parity(state.target, state.before, state.candidate);
      const live = await change(
        state,
        'promote',
        state.stage,
        atVersion(state.candidate.id)
      );
      await Promise.all([
        provider.smoke(state.target, state.before.sha),
        provider.verifyActive(
          state.target,
          live,
          state.candidate,
          state.before
        ),
      ]);
      state.evidence.verifiedAt = now();
      status(state, 'live');
    });
    checkPin();
    receipt.verifiedAt = now();
    receipt.mainPushToVerifiedSeconds = plan.mainPushObservedAt
      ? Math.max(
          0,
          (Date.parse(receipt.verifiedAt) -
            Date.parse(plan.mainPushObservedAt)) /
            1000
        )
      : null;
    return receipt;
  } catch (error) {
    receipt.failed = true;
    await Promise.all(states.map(restore));
    throw error;
  } finally {
    receipt.finishedAt = now();
    save();
  }
}

async function main(mode, env) {
  const options = {
    sha: env.VINEXT_PRODUCTION_SHA,
    runId: env.VINEXT_SEAL_RUN_ID,
    families: env.VINEXT_FAMILIES,
    directory: join(env.RUNNER_TEMP, 'vinext-verified-seal'),
  };
  if (mode === 'resolve') {
    const resolved = resolveTriggerAdmission(env);
    if (env.GITHUB_OUTPUT) {
      appendFileSync(
        env.GITHUB_OUTPUT,
        [
          `should_publish=${resolved.shouldPublish}`,
          `sha=${resolved.sha}`,
          `seal_run_id=${resolved.runId}`,
          `families=${resolved.families}`,
        ].join('\n') + '\n'
      );
    }
    return resolved;
  }
  if (mode === 'admit') return admitPublish(options);
  if (mode === 'prepare') return preparePublish(options);
  assert.equal(mode, 'publish', 'Unknown publisher command');
  const token = env.VINEXT_HOSTED_PUBLISH_TOKEN;
  delete env.VINEXT_HOSTED_PUBLISH_TOKEN;
  admitPublish(options);
  const plan = readPublishPlan(options);
  const directory = join(env.RUNNER_TEMP, 'vinext-publish-work');
  mkdirSync(directory, { mode: 0o700 });
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9]\d{0,19}$/u);
  return publishFamilies(plan, {
    provider: cloudflareProvider({ token }),
    directory,
    receiptPath: join(env.RUNNER_TEMP, 'vinext-publish-receipt.json'),
    checkPin: () => assertProductionRef(options.sha),
    runIdentity: env.GITHUB_RUN_ID,
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const mode = process.argv[2];
  try {
    await main(mode, process.env);
    console.log(`Vinext ${mode} passed`);
  } catch {
    // Provider responses and assertions can contain private settings.
    console.error(
      'Vinext publisher stopped. Consult the scoped, redacted phase receipt.'
    );
    process.exitCode = 1;
  }
}

export function readPublishPlan({ directory, sha, runId, families }) {
  const plan = JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'));
  assert.equal(plan.sha, sha, 'Prepared production SHA changed');
  assert.equal(plan.runId, runId, 'Prepared seal run changed');
  const selected = selectFamilies(families);
  assert.deepEqual(
    Object.keys(plan.families),
    selected,
    'Prepared selection changed'
  );
  return {
    ...plan,
    targets: selected.map((family) => {
      const dir = join(directory, 'sealed', family);
      const { seal, sealSha256 } = verifySealedFamily(dir, sha, {
        expectedFamily: family,
      });
      assert.equal(
        sealSha256,
        plan.families[family],
        'Prepared seal digest changed'
      );
      return { family, dir, seal, digest: sealSha256 };
    }),
  };
}
