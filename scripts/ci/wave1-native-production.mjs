import {
  wave1EffectFence,
  wave1GuardedUpload,
} from './wave1-independent-publication.mjs';
import { canonicalDeploymentId } from './wave1-production-deployments.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { productionServingTopologyFor } from './production-serving-topology.ts';
import { artifactDigest } from './wave1-native-artifact.mjs';
import {
  assertInactiveCandidatesSafe,
  classifyMatchingVersions,
} from './wave1-native-candidate.mjs';
import { isHistoricalVersionNotFound } from './wave1-native-historical-version.mjs';
import {
  needsOwnerBaseline,
  ownerBaselineOutcome,
} from './wave1-native-history-baseline.mjs';
import { noPriorPublicationHistory } from './wave1-native-history-outcomes.mjs';
import { assertNoEarlierUpload } from './wave1-native-production-history.mjs';
import {
  assertActiveVersionsPresent,
  assertLiveRollbackUnchanged,
  readAllVersions,
  readAllDeployments,
  confirmMissingHistoricalVersions,
} from './wave1-native-production-guards.mjs';
import { assertResolvedVersionsAbsent } from './wave1-native-production-resolution.mjs';
import {
  logSkippedSettingsCheck,
  settingsExpectation,
} from './wave1-native-emitted-observability.mjs';
import { profiles } from './wave1-native-profile.mjs';
import { preflightDiagnostics } from './wave1-native-preflight-diagnostics.mjs';
import { productionInputs } from './wave1-native-production-inputs.mjs';
import { readProductionTopology } from './wave1-native-production-topology.mjs';
import {
  boundedJson,
  matchesVersion,
  requireRollback,
  uploadArtifact,
} from './wave1-native-publish.mjs';
import {
  assertLiveObservabilityBeforeDeploy,
  waitForScriptObservability,
} from './wave1-native-script-settings.mjs';
import {
  NativeUploadError,
  PUBLICATION_FAILURE_REASONS,
  productionFailureMessage,
} from './wave1-native-upload-error.mjs';
import { UploadLimitsError } from './wave1-native-upload-limits.mjs';
import { gateOrRollBack, minimumGateMs } from './wave1-production-health.mjs';
import * as floor from './wave1-rollback-guard.mjs';
import { supersedingSha } from './wave1-production-supersede.mjs';
import { recoverPublication } from './wave1-production-recovery.mjs';
import { servingProof } from './wave1-secret-baseline.mjs';
import { stageSmokeSwitch } from './wave1-staged-publish.mjs';
import { compareUploadedModules } from './wave1-uploaded-modules.mjs';
// Historical absence codes require provider confirmation and approval.
const approvedHistoricalVersionNotFoundCodes = new Map();

export { UPLOAD_BUDGET_MS } from './wave1-native-production-inputs.mjs';
export { assertRouteFree } from './wave1-native-production-topology.mjs';

export async function main(options = {}) {
  const { argv = process.argv.slice(2), env = process.env } = options;
  const [requestedApp, sha, mode] = argv;
  const app = Object.hasOwn(profiles.apps, requestedApp)
    ? requestedApp
    : 'unknown';
  const diagnostics = preflightDiagnostics({
    app,
    worker: profiles.apps[app]?.productionWorker,
    sha,
    env,
    enabled: mode === 'preflight',
  });
  try {
    return await publish({ ...options, argv, env, diagnostics });
  } catch (error) {
    diagnostics.report(error);
    throw error;
  }
}

async function publish({
  argv,
  env,
  diagnostics: { mark, read, recordHistoryOutcome },
  fetcher = fetch,
  exec,
  appRoot,
  preflightTimeoutMs = 150_000,
  historyReadOptions,
  settingsTiming,
  readWorkerConfig,
  servingTopology,
  healthFetcher = fetch,
  healthSleep,
  healthOptions = {},
  smokeOptions = {},
  moduleReadTimeoutMs,
}) {
  const [app, sha, mode] = argv;
  assert.ok(['all', 'preflight', 'upload', 'verify', 'recover'].includes(mode));
  assert.ok(Object.hasOwn(profiles.apps, app), 'Unknown wave-1 frontend');
  assert.match(sha ?? '', /^[a-f0-9]{40}$/);
  if (mode === 'recover')
    return recoverPublication({
      app,
      sha,
      env,
      accountId: profiles.accountId,
      fetcher,
      sleep: healthSleep,
    });
  const inputs = productionInputs({ app, sha, mode, env, appRoot, mark });
  const { deadlineAt, token, topologyToken, validate, leaseEnv } = inputs;
  ({ root: appRoot, uploadEnv: env } = inputs);
  // Tests pass null for a route-free Worker; production reads tuturuuu.ci.ts.
  mark('reviewed production serving topology', 'valid release topology record');
  if (servingTopology === undefined)
    servingTopology = productionServingTopologyFor(app);
  const { receipt, config, parsedConfig } = validate();
  const p = receipt.profile;
  mark(
    'Build Output observability',
    'emitted settings match the release profile'
  );
  const expectedObservability = await settingsExpectation({
    app,
    appRoot,
    environment: 'production',
    sha,
    worker: p.name,
    readWorkerConfig,
  });
  const digest = artifactDigest(receipt);
  const base = `https://api.cloudflare.com/client/v4/accounts/${p.accountId}`;
  let deadline = AbortSignal.timeout(preflightTimeoutMs);
  const boundedFetch = (url, options) =>
    fetcher(url, {
      ...options,
      signal: AbortSignal.any([options.signal, deadline]),
    });
  const readJson = (url, credential = topologyToken) =>
    read(url, () => boundedJson(url, credential, boundedFetch));
  const provider = (url) =>
    read(url, async () => {
      const response = await boundedJson(url, topologyToken, boundedFetch);
      assert.equal(response.success, true, 'Provider observation failed');
      return response.result;
    });
  const script = `${base}/workers/scripts/${p.name}`;
  const topology = () =>
    readProductionTopology({
      base,
      script,
      profile: p,
      servingTopology,
      provider,
      readJson,
      mark,
    });
  mark('publication receipt path', 'runner temporary directory');
  const path = resolve(env.RUNNER_TEMP, `${app}-production-publication.json`);
  let record;
  let before;
  const save = () => {
    try {
      writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, {
        mode: 0o600,
      });
    } catch (error) {
      mark('publication receipt write', 'saved publication receipt');
      throw error;
    }
  };
  if (mode === 'all' || mode === 'preflight') {
    before = await topology();
    const names = await provider(`${script}/secrets`);
    mark('Cloudflare secret inventory shape', 'array of secret names');
    assert.ok(Array.isArray(names));
    for (const name of p.secrets) {
      mark(
        'Cloudflare required secret binding',
        'name present in the Worker secret inventory',
        name
      );
      assert.ok(
        names.some((secret) => secret.name === name),
        `Missing production secret name: ${name}`
      );
    }
    mark(
      'Cloudflare Workers deployment inventory',
      'complete paginated deployment history'
    );
    const deployments = await readAllDeployments({
      script,
      token: topologyToken,
      fetchJson: readJson,
    });
    mark(
      'Cloudflare initial deployment',
      'at least one provisioned deployment'
    );
    assert.ok(
      Array.isArray(deployments) && deployments.length > 0,
      'Initial private Worker and rollback version must be provisioned'
    );
    mark(
      'Cloudflare Workers version inventory',
      'complete paginated version inventory'
    );
    const versionItems = await readAllVersions({
      script,
      token: topologyToken,
      fetchJson: readJson,
    });
    mark(
      'active Cloudflare deployment versions',
      'all active deployment version IDs listed'
    );
    assertActiveVersionsPresent({
      deployments: deployments.slice(0, 1),
      versionItems,
    });
    mark(
      'Cloudflare historical version confirmation',
      'all deployment references accounted for'
    );
    const approvedMissingVersionCode =
      approvedHistoricalVersionNotFoundCodes.get(app);
    const confirmedMissingHistoricalIds =
      approvedMissingVersionCode === undefined
        ? undefined
        : await confirmMissingHistoricalVersions({
            deployments,
            versionItems,
            isVersionMissing: (id) =>
              read(`${script}/versions/${id}`, () =>
                isHistoricalVersionNotFound({
                  url: `${script}/versions/${id}`,
                  token: topologyToken,
                  fetcher: boundedFetch,
                  approvedCode: approvedMissingVersionCode,
                })
              ),
          });
    mark(
      'historical Cloudflare deployment versions',
      'all deployment version IDs listed or confirmed absent'
    );
    assertActiveVersionsPresent({
      deployments,
      versionItems,
      confirmedMissingHistoricalIds,
    });
    const matches = [];
    const observedVersions = [];
    const observed = (id) =>
      observedVersions.find(
        (version) =>
          canonicalDeploymentId(version.id) === canonicalDeploymentId(id)
      );
    for (const [index, item] of versionItems.entries()) {
      const target = `${p.name} (version ${index + 1} of ${versionItems.length})`;
      mark(
        'Cloudflare version inventory identity',
        'version ID is a UUID',
        target
      );
      assert.match(
        item.id ?? '',
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
      const version = await provider(`${script}/versions/${item.id}`);
      observedVersions.push(version);
      mark(
        'Cloudflare version detail identity',
        'version detail ID matches the inventory ID',
        target
      );
      assert.equal(
        canonicalDeploymentId(version.id),
        canonicalDeploymentId(item.id),
        'Hosted version detail does not match the inventory ID'
      );
      if (matchesVersion(version, sha, digest))
        matches.push(canonicalDeploymentId(version.id));
    }
    mark(
      'resolved Cloudflare versions',
      'resolved failed versions absent from the inventory'
    );
    assertResolvedVersionsAbsent({ app, versions: observedVersions });
    mark(
      'candidate and rollback classification',
      'matching version is active or the upload is safe'
    );
    const { activeMatch, candidates } = classifyMatchingVersions({
      deployments,
      matches,
    });
    mark(
      'Cloudflare earlier rollback deployment',
      'distinct earlier rollback available'
    );
    assert.ok(
      candidates.length > 0,
      'No earlier rollback deployment; require the original receipt'
    );
    mark(
      'Cloudflare rollback deployment',
      'valid earlier deployment totaling 100% traffic'
    );
    const rollback = requireRollback(candidates);
    if (activeMatch) {
      mark(
        'Cloudflare rollback version inventory',
        'active and rollback version IDs listed'
      );
      assertActiveVersionsPresent({
        deployments,
        rollback,
        versionItems,
        confirmedMissingHistoricalIds,
      });
    }
    record = {
      schema: 1,
      app,
      sha,
      digest,
      worker: p.name,
      rollback,
      topology: before,
      state: 'preflight',
      runId: env.GITHUB_RUN_ID,
      runAttempt: env.GITHUB_RUN_ATTEMPT,
      preflightAt: Date.now(),
      ...(activeMatch ? { versionId: matches[0], reconciled: true } : {}),
    };
    if (!activeMatch) {
      const settled = { restoredContext: null };
      mark(
        'GitHub publication history replay fence',
        'recognized current attempt and no unresolved earlier upload'
      );
      const history = await assertNoEarlierUpload({
        env,
        sha,
        app,
        worker: p.name,
        rollback,
        fetcher: boundedFetch,
        observeRead: read,
        readOptions: historyReadOptions,
        requireOwnerBaseline: needsOwnerBaseline(env, app),
        ...(await servingProof({
          app,
          rollback,
          versionItems,
          observedVersions,
        })),
        preflightDeadline: deadline,
        preflightLimitMs: preflightTimeoutMs,
        onRestoredReceipt: (receipt, context) => {
          settled.restoredContext = { receipt, ...context };
        },
        onReconciledRecord: (record) => (settled.reconciledRecord = record),
      });
      const baseline =
        history === noPriorPublicationHistory ? undefined : history;
      if (
        history === noPriorPublicationHistory ||
        history?.kind === ownerBaselineOutcome
      ) {
        record.historyOutcome = history.kind;
        recordHistoryOutcome(history.kind);
      }
      // A newer production push may already serve: an older SHA never
      // downgrades it and stops here as superseded, before any write. An
      // in-flight upload is never cancelled; the per-app upload queue runs
      // the next attempt after it.
      mark(
        'serving version source proof',
        'single serving SHA on the admitted production history'
      );
      const { live, newer } = await supersedingSha({
        env,
        sha,
        deployment: deployments[0],
        baseline,
        fetcher: boundedFetch,
        observeRead: read,
        readVersion: async (id) =>
          observed(id) ?? (await provider(`${script}/versions/${id}`)),
      });
      if (newer) {
        record = {
          schema: 1,
          app,
          sha,
          digest,
          worker: p.name,
          state: 'superseded',
          ...(record.historyOutcome
            ? { historyOutcome: record.historyOutcome }
            : {}),
          liveSha: newer,
          runId: env.GITHUB_RUN_ID,
          runAttempt: env.GITHUB_RUN_ATTEMPT,
          preflightAt: Date.now(),
        };
        save();
        return record;
      }
      mark(
        'inactive Cloudflare candidate safety',
        'undeployed versions match the permitted history and configuration'
      );
      const inactiveCandidateIds = assertInactiveCandidatesSafe({
        deployments,
        observedVersions,
        matches,
        sha,
        digest,
        repository: env.GITHUB_REPOSITORY,
        app,
        worker: p.name,
        rollback,
        ...settled,
        activeSha: live,
        expectedConfig: parsedConfig,
      });
      // The proven serving SHA identifies this baseline to later attempts.
      record.servingSha = live;
      await floor.recordVerdict(env, record, fetcher, topologyToken, script);
      if (inactiveCandidateIds.length)
        record.inactiveCandidateIds = inactiveCandidateIds;
      if (expectedObservability !== null) {
        // Publication never writes settings: refuse drift before any write.
        mark(
          'Cloudflare script settings',
          'live observability equals the release profile before deploy'
        );
        assertLiveObservabilityBeforeDeploy({
          worker: p.name,
          expected: expectedObservability,
          settings: await provider(`${script}/script-settings`),
        });
      }
    }
    mark(
      'Build Output dry run and upload limits',
      'successful credential-free cf dry run within upload limits'
    );
    try {
      record.measurements = await uploadArtifact({
        env,
        appRoot,
        app,
        environment: 'production',
        config,
        sha,
        digest,
        p,
        exec,
        dryRun: true,
        secretNames: names.map((secret) => secret.name),
      });
    } catch (error) {
      if (error instanceof UploadLimitsError) {
        record.measurements = error.measurements;
        record.state = 'refused-before-upload';
        record.uploadFailure = {
          reason: PUBLICATION_FAILURE_REASONS.UPLOAD_REFUSED,
          phase: 'preflight',
        };
        save();
      }
      throw error;
    }
    save();
    const after = await topology();
    mark(
      'Cloudflare serving topology stability',
      'same topology as the initial read'
    );
    assert.deepEqual(after, before, 'Serving topology changed before upload');
    validate();
    mark(
      'production preflight time budget',
      'preflight completed within its time budget'
    );
    deadline.throwIfAborted();
    // Only a young preflight uploads; its age runs from this confirmation.
    record.preflightAt = Date.now();
    save();
    if (mode === 'preflight') return record;
  } else {
    record = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(record.app, app);
    assert.equal(record.sha, sha);
    assert.equal(record.digest, digest);
    assert.equal(record.worker, p.name);
    assert.equal(record.runId, env.GITHUB_RUN_ID);
    assert.equal(record.runAttempt, env.GITHUB_RUN_ATTEMPT);
    // The preflight proved a newer SHA already serves: nothing to upload.
    if (record.state === 'superseded') return record;
    before = record.topology;
  }
  const accept = async (id) => {
    const version = await provider(`${script}/versions/${id}`);
    assert.ok(
      matchesVersion(version, sha, digest),
      'Uploaded SHA/artifact identity mismatch'
    );
    const active = await provider(`${script}/deployments`);
    assert.deepEqual(
      active.deployments?.[0]?.versions?.map((entry) => ({
        ...entry,
        version_id: canonicalDeploymentId(entry.version_id),
      })),
      [{ version_id: canonicalDeploymentId(id), percentage: 100 }]
    );
    if (expectedObservability === null) logSkippedSettingsCheck(p.name);
    else {
      // The poll and the topology readback after it each get their own 60 s.
      await waitForScriptObservability({
        worker: p.name,
        expected: expectedObservability,
        readSettings: (signal) =>
          boundedJson(
            `${script}/script-settings`,
            topologyToken,
            fetcher,
            undefined,
            signal
          ),
        timing: settingsTiming,
      });
      deadline = AbortSignal.timeout(60_000);
    }
    assert.deepEqual(
      await topology(),
      before,
      'Upload changed serving topology'
    );
    validate();
  };
  if (mode === 'all' || mode === 'upload') {
    assert.equal(record.state, 'preflight');
    assert.ok(
      Date.now() - record.preflightAt >= 0 &&
        Date.now() - record.preflightAt < 120_000,
      'Preflight expired; start a fresh read-only preflight'
    );
    validate();
    deadline.throwIfAborted();
    let manifest;
    if (!record.reconciled) {
      const verifyDeployment = () =>
        assertLiveRollbackUnchanged({
          script,
          token,
          fetchJson: (url, credential) =>
            boundedJson(url, credential, boundedFetch),
          expected: record.rollback,
        });
      await verifyDeployment();
      const revalidate = wave1EffectFence(leaseEnv, sha);
      revalidate?.();
      record.state = 'pending';
      save();
      try {
        ({ versionId: record.versionId, manifest } = await uploadArtifact({
          env,
          appRoot,
          app,
          environment: 'production',
          config,
          sha,
          digest,
          cfToken: token,
          p,
          exec,
          measurements: record.measurements,
          // A version without traffic; stageSmokeSwitch moves traffic.
          traffic: 'version-only',
          withManifest: true,
          guardedUpload: wave1GuardedUpload({
            env,
            provider: boundedFetch,
            token,
            profile: p,
            verifyDeployment,
            revalidate,
          }),
        }));
      } catch (error) {
        if (error instanceof NativeUploadError) {
          record.uploadFailure = error.uploadFailure;
          save();
        }
        throw error;
      }
    }
    if (record.reconciled) {
      record.state = 'uploaded';
      save();
    } else {
      record.state = 'uploaded-version';
      save();
      // The uploaded version must hold exactly the emitted modules before any
      // deployment names it; a dropped module graph fails here, not in traffic.
      await compareUploadedModules({
        record,
        save,
        manifest,
        accountId: p.accountId,
        worker: p.name,
        token,
        fetcher,
        timeoutMs: moduleReadTimeoutMs,
        sleep: healthSleep,
      });
      const request = (url, credential, body) =>
        boundedJson(url, credential, fetcher, body);
      const guard = floor.recordedGuard(env, record);
      await stageSmokeSwitch({
        rollbackGuard: guard,
        beforeEffect: wave1EffectFence(leaseEnv, sha),
        beforeRecovery: wave1EffectFence(env, sha, { recovery: true }),
        app,
        sha,
        worker: p.name,
        record,
        save,
        script,
        token,
        request,
        cases: profiles.apps[app]?.releaseRecipe?.smokeSpec?.cases ?? [],
        smokeFetcher: healthFetcher,
        sleep: healthSleep,
        smokeOptions,
        deadlineAt: smokeOptions.deadlineAt ?? deadlineAt,
        gateReserveMs: minimumGateMs(healthOptions),
      });
      await gateOrRollBack({
        rollbackGuard: guard,
        app,
        sha,
        record,
        save,
        script,
        token,
        request,
        healthFetcher,
        sleep: healthSleep,
        options: { deadlineAt, ...healthOptions },
        beforeRollback: wave1EffectFence(env, sha, { recovery: true }),
      });
    }
    if (mode === 'upload') return record;
  }
  assert.ok(
    record.reconciled
      ? record.state === 'uploaded'
      : record.state === 'healthy',
    'Upload did not pass its staged smoke and health gate'
  );
  deadline = AbortSignal.timeout(60_000);
  await accept(record.versionId);
  record.state = 'accepted-private';
  save();
  return record;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main()
    .then((record) =>
      console.log(`${record.state}: ${record.worker}; routing remains separate`)
    )
    .catch((error) => {
      if (process.argv[4] !== 'preflight')
        console.error(productionFailureMessage(error));
      process.exitCode = 1;
    });
}
