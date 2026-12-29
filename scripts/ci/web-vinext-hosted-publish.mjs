import { readPublishPlan, selectFamilies } from './web-vinext-hosted-plan.mjs';
import {
  receiptHash,
  startPins,
  assertClaim,
  finishPin,
} from './web-vinext-release-pin.mjs';
export { readPublishPlan, selectFamilies };
import assert from 'node:assert/strict';
import { toolingDigest, assertTooling } from './web-vinext-tooling.mjs';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSha } from './web-vinext-sealed-artifact.mjs';
import {
  assertGitHubAncestor,
  readObservedMainHead,
  requireAppReleaseCi,
} from './independent-release-ci.mjs';
import { assertPublishRef } from './web-vinext-hosted-ref.mjs';
import {
  assertLiveAncestor,
  vinextRestoreAllowed,
  vinextRollbackGuard,
} from './web-vinext-rollback-guard.mjs';
import { refuseUnguardedRollback } from './rollback-floor-guard.mjs';
import {
  acceptLeftoversInput,
  formatAcceptLeftovers,
  leftoverSealRunIds,
  readAcceptWindow,
} from './web-vinext-hosted-accept.mjs';
import { receiptSource } from './web-vinext-hosted-receipt-source.mjs';
import { ssoSecretsRequested } from './web-sso-bindings.mjs';
import * as baseline from './web-vinext-hosted-operator-baseline.mjs';
import * as chain from './web-vinext-hosted-accept-chain.mjs';
import {
  loadRollbackPlan,
  restoreWebVersion,
  rollbackInput,
} from './web-vinext-hosted-rollback.mjs';
import {
  checkRestoredWebMounts,
  webMountPublicationCheck,
} from './web-mount-publication.mjs';
import {
  allOrFail,
  boundedOrFail,
  UPLOAD_CONCURRENCY,
} from './web-vinext-hosted-phase.mjs';
import { ghCli, verifyProvenance } from './web-vinext-sealed-provenance.mjs';
import {
  cloudflareProvider,
  matchesDigest,
  VINEXT_FAMILIES,
} from './web-vinext-hosted-provider.mjs';

export { assertLiveAncestor, assertPublishRef, UPLOAD_CONCURRENCY };
export const ENVIRONMENT = 'web-vinext-production-publish';
const REPO = 'repos/tutur3u/platform';
export function assertProductionRef(sha, gh = ghCli) {
  assertPublishRef(sha, 'production', gh);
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
  ssoSecretsRequested(env);
  if (env.VINEXT_ROLLBACK_RUN_ID) {
    acceptLeftoversInput(env, VINEXT_FAMILIES);
    baseline.operatorBaselineInput(env, VINEXT_FAMILIES);
    const input = rollbackInput(env);
    assertProtectedEnvironment(gh);
    loadRollbackPlan(input, env.RUNNER_TEMP, gh);
    return {
      shouldPublish: false,
      rollbackRunId: input.runId,
      families: input.family,
    };
  }
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const independent = env.VINEXT_INDEPENDENT_RELEASE === 'true';
    if (independent) {
      assert.equal(env.GITHUB_REF, 'refs/heads/main');
      assertSha(env.VINEXT_SOURCE_SHA);
      assertSha(env.TRIGGER_HEAD_SHA);
      assert.ok(
        !env.VINEXT_PRODUCTION_SHA,
        'Use source_sha for an independent release'
      );
      assertGitHubAncestor(
        env.VINEXT_SOURCE_SHA,
        env.TRIGGER_HEAD_SHA,
        gh,
        'Source SHA is not reachable from the dispatched main head'
      );
    } else {
      assert.ok(!env.VINEXT_SOURCE_SHA, 'source_sha requires release=true');
    }
    const sha = independent ? env.VINEXT_SOURCE_SHA : env.VINEXT_PRODUCTION_SHA;
    const runId = env.VINEXT_SEAL_RUN_ID;
    const families = selectFamilies(env.VINEXT_FAMILIES).join(',');
    const accepted = acceptLeftoversInput(env, families.split(','));
    const operator = baseline.operatorBaselineInput(env, families.split(','));
    admitPublish({
      sha,
      runId,
      families,
      gh,
      independent,
      env,
      previousMainHead: independent ? env.TRIGGER_HEAD_SHA : undefined,
    });
    if (independent)
      requireAppReleaseCi({ appDir: 'apps/web', source: sha, gh });
    return {
      shouldPublish: true,
      sha,
      runId,
      families,
      acceptLeftovers: formatAcceptLeftovers(accepted),
      leftoverSealRunIds: leftoverSealRunIds(env, families.split(',')).join(),
      ...(operator && { operator }),
      ...(independent && { independent }),
    };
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

export function admitPublish({
  sha,
  runId,
  families,
  gh = ghCli,
  independent = false,
  env = process.env,
  previousMainHead,
}) {
  selectFamilies(families);
  assert.match(runId ?? '', /^[1-9]\d{0,19}$/u, 'Invalid seal run ID');
  assertProtectedEnvironment(gh);
  assertPublishRef(sha, independent ? 'main' : 'production', gh, {
    env,
    previousMainHead,
  });
}

export function preparePublish({
  sha,
  runId,
  families,
  directory,
  gh = ghCli,
  verify = verifyProvenance,
  digest = toolingDigest,
  independent = false,
  env = process.env,
  previousMainHead,
  acceptLeftovers = {},
  leftoverRuns = [],
  currentRunId,
}) {
  const selected = selectFamilies(families);
  assertPublishRef(sha, independent ? 'main' : 'production', gh, {
    env,
    previousMainHead,
  });
  const {
    families: available,
    receipt,
    run,
  } = verify({
    runId,
    sha,
    outDir: directory,
    requireExactRunHead: true,
    ...(independent && { checkedTooling: digest(env.VINEXT_WORKFLOW_SHA) }),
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
    ...(independent && {
      build: receipt.run,
      receiptHash: receiptHash(directory),
    }),
    families: Object.fromEntries(
      selected.map((name) => [name, receipt.families[name].sealSha256])
    ),
    ...(Object.keys(acceptLeftovers).length > 0 && {
      acceptWindow: readAcceptWindow({ sealRun: run, currentRunId, gh }),
    }),
    ...chain.prepareLeftoverSeals(leftoverRuns, { sha, directory, gh, verify }),
    ...baseline.prepareOperatorBaseline(env, selected, {
      sha,
      directory,
      gh,
      verify,
    }),
  };
  writeFileSync(join(directory, 'plan.json'), JSON.stringify(plan), {
    mode: 0o600,
  });
  return plan;
}

function now() {
  return new Date().toISOString();
}

/** All targets must pass staged smoke before any production traffic moves. */
export async function publishFamilies(
  plan,
  {
    provider,
    directory,
    receiptPath,
    checkPin,
    pinWrites,
    runIdentity,
    checkLiveSource,
    checkMounts = async () => {},
    rollbackGuard = refuseUnguardedRollback,
  }
) {
  const receipt = {
    sha: plan.sha,
    sealRunId: plan.runId,
    mainPushObservedAt: plan.mainPushObservedAt,
    ...(plan.build && { build: plan.build }),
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
      const allowed = await vinextRestoreAllowed({
        state,
        current,
        status,
        guard: rollbackGuard,
        stageShares: stageShares(state),
      });
      if (!allowed) return;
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
      await checkLiveSource?.(before.sha, plan.sha);
      state.evidence.preimage = {
        version: before.version.id,
        deployment: before.deployment.id,
        ...(before.operatorBaseline && { operatorBaselineSha: before.sha }),
      };
      if (before.acceptedLeftover)
        state.evidence.leftoverAcceptance = before.acceptedLeftover;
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
    const liveShas = states.map((state) => {
      assertSha(state.before?.sha);
      return state.before.sha;
    });
    const writes = states.filter(({ evidence }) => evidence.status !== 'no-op');
    checkPin(liveShas);
    await checkMounts();
    const pins = await pinWrites?.(writes);
    await boundedOrFail(
      writes,
      async (state) => {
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
      },
      UPLOAD_CONCURRENCY
    );
    checkPin();
    await checkMounts();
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
    await allOrFail(writes, (state) =>
      provider.parity(state.target, state.before, state.candidate)
    );
    checkPin();
    await checkMounts();
    await allOrFail(writes, async (state) => {
      const live = await change(
        state,
        'promote',
        state.stage,
        atVersion(state.candidate.id)
      );
      const [observed] = await Promise.all([
        provider.smoke(state.target, state.before.sha),
        provider.verifyActive(
          state.target,
          live,
          state.candidate,
          state.before
        ),
      ]);
      state.evidence.verifiedAt = now();
      if (pins)
        state.evidence.pin = await finishPin(
          pins.get(state.before.sha),
          observed,
          provider,
          state
        );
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

export function hostedPublishToken(env, gh = ghCli) {
  assert.equal(env.GITHUB_ACTIONS, 'true', 'Hosted Actions context required');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    'tutur3u/platform/.github/workflows/web-vinext-families-publish.yaml@refs/heads/main'
  );
  assert.ok(
    ['workflow_dispatch', 'workflow_run'].includes(env.GITHUB_EVENT_NAME),
    'Unexpected hosted publish trigger'
  );
  assert.equal(env.VINEXT_PUBLISH_ENVIRONMENT, ENVIRONMENT);
  assertProtectedEnvironment(gh);
  const token = env.VINEXT_HOSTED_PUBLISH_TOKEN;
  delete env.VINEXT_HOSTED_PUBLISH_TOKEN;
  return token;
}

async function main(mode, env) {
  const options = {
    sha: env.VINEXT_PRODUCTION_SHA,
    runId: env.VINEXT_SEAL_RUN_ID,
    families: env.VINEXT_FAMILIES,
    independent: env.VINEXT_INDEPENDENT_RELEASE === 'true',
    directory: join(env.RUNNER_TEMP, 'vinext-verified-seal'),
  };
  if (mode === 'resolve') {
    const resolved = resolveTriggerAdmission(env);
    if (env.GITHUB_OUTPUT) {
      appendFileSync(
        env.GITHUB_OUTPUT,
        [
          `should_publish=${resolved.shouldPublish}`,
          `sha=${resolved.sha ?? ''}`,
          `seal_run_id=${resolved.runId ?? ''}`,
          `families=${resolved.families}`,
          `independent_release=${resolved.independent === true}`,
          `rollback_run_id=${resolved.rollbackRunId ?? ''}`,
          `accept_leftovers=${resolved.acceptLeftovers ?? ''}`,
          `leftover_seal_run_ids=${resolved.leftoverSealRunIds ?? ''}`,
          `operator_baseline=${resolved.operator ? `${resolved.operator.entry.family}=${resolved.operator.entry.version}` : ''}`,
          `operator_baseline_seal_run_id=${resolved.operator?.runId ?? ''}`,
        ].join('\n') + '\n'
      );
    }
    return resolved;
  }
  const mainAnchor = () =>
    options.independent
      ? (readObservedMainHead(env) ?? env.GITHUB_SHA)
      : undefined;
  if (mode === 'admit')
    return admitPublish({ ...options, env, previousMainHead: mainAnchor() });
  if (mode === 'prepare')
    return preparePublish({
      ...options,
      env,
      previousMainHead: mainAnchor(),
      currentRunId: env.GITHUB_RUN_ID,
      acceptLeftovers: acceptLeftoversInput(
        env,
        selectFamilies(options.families)
      ),
      leftoverRuns: leftoverSealRunIds(env, VINEXT_FAMILIES),
    });
  assert.equal(mode, 'publish', 'Unknown publisher command');
  if (env.VINEXT_ROLLBACK_RUN_ID) {
    const plan = loadRollbackPlan(rollbackInput(env), env.RUNNER_TEMP);
    const token = hostedPublishToken(env);
    const receipt = join(env.RUNNER_TEMP, 'vinext-rollback-receipt.json');
    const record = (data) => {
      writeFileSync(receipt + '.next', JSON.stringify(data) + '\n', {
        mode: 0o600,
      });
      renameSync(receipt + '.next', receipt);
    };
    const provider = cloudflareProvider({
      checkClaim: options.independent ? () => assertClaim(env) : undefined,
      token,
    });
    return restoreWebVersion(
      plan,
      provider,
      record,
      (target) => checkRestoredWebMounts({ ...target, env }),
      vinextRollbackGuard({ provider, token: env.GH_TOKEN })
    );
  }
  const token = hostedPublishToken(env);
  admitPublish({ ...options, env, previousMainHead: mainAnchor() });
  const plan = readPublishPlan(options);
  if (options.independent) {
    assertTooling(plan.build, env.VINEXT_WORKFLOW_SHA);
    for (const target of plan.targets) {
      assert.deepEqual(target.seal.build, plan.build, 'Seal identity changed');
      assert.equal(target.seal.build.sourceSha, plan.sha);
    }
  }
  const directory = join(env.RUNNER_TEMP, 'vinext-publish-work');
  mkdirSync(directory, { mode: 0o700 });
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9]\d{0,19}$/u);
  const pinBranch = options.independent ? 'main' : 'production';
  const acceptLeftovers = acceptLeftoversInput(
    env,
    selectFamilies(options.families)
  );
  const leftoverSeals = chain.loadLeftoverSeals(plan, options.directory, env);
  const provider = cloudflareProvider({
    checkClaim: options.independent ? () => assertClaim(env) : undefined,
    token,
    pinBranch,
    acceptLeftovers,
    acceptWindow: plan.acceptWindow,
    leftoverSeals,
    operatorBaseline: baseline.loadOperatorBaseline(
      plan,
      options.directory,
      env
    ),
    failedReceipts: receiptSource(plan.sha, directory, env, {
      leftoverSeals,
    }),
  });
  return publishFamilies(plan, {
    checkMounts: webMountPublicationCheck(plan, env),
    provider,
    rollbackGuard: vinextRollbackGuard({ provider, token: env.GH_TOKEN }),
    directory,
    receiptPath: join(env.RUNNER_TEMP, 'vinext-publish-receipt.json'),
    pinWrites: options.independent
      ? (writes) => startPins(plan, options.directory, env, writes, provider)
      : undefined,
    checkPin: (liveShas = []) =>
      assertPublishRef(options.sha, pinBranch, ghCli, {
        liveShas,
        env,
        previousMainHead: mainAnchor(),
      }),
    checkLiveSource: assertLiveAncestor,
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
  } catch (error) {
    if (error.message === 'Missing release tooling hash')
      console.error('Missing release tooling hash. Build a fresh seal.');
    // Provider responses and assertions can contain private settings.
    console.error(
      'Vinext publisher stopped. Consult the scoped, redacted phase receipt.'
    );
    process.exitCode = 1;
  }
}
