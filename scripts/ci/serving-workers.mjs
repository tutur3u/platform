//
// Republishes an already-serving Worker from the sealed artifact its own
// workflow built at the exact production SHA, through the cf Build Output path
// (void-cf-output.mjs, void-cf-publisher.mjs). Each publish:
// - stops unless the stop fence, the deploy credentials and the production
//   publication policy admit the selected mode and app;
// - never downgrades: the live build must be an ancestor of the new source;
// - uploads one version with no traffic and a strict binding check against serving;
// - refuses a build output that is not stamped for the source or not sealed;
// - stages it at 0% beside serving, smokes it through the version-override
//   header, accepting only responses stamped with the source build, and
//   compares every probe with serving, then restores serving alone, all
//   inside the stage window and a separate recovery window;
// - moves traffic only while serving is still the captured version, waits for
//   the public build, and recovers failed assignments when the GH-446
//   rollback floor allows it (rollback-floor-guard.mjs);
// - reports asset failures after assignment without moving traffic again.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  admitServingRelease,
  servingReleaseFences,
} from './serving-worker-release-admission.mjs';
import {
  appConfig,
  liveMountHeld,
  SERVING_WORKERS,
  servingPublicationHold,
} from './serving-workers-apps.mjs';
import {
  satelliteWrites,
  uncertainPublication,
  uploadedVersionMayExist,
} from './satellite-worker-writes.mjs';
import {
  createCloudflare,
  probe,
  wait,
  withRetry,
} from './serving-workers-cloudflare.mjs';
import {
  cfCallCap,
  checkWindow,
  openWindow,
  PUBLISHER_CALL_MS,
  RECOVERY_WINDOW_MS,
  STAGE_WINDOW_MS,
} from './serving-workers-deadline.mjs';
import { plan } from './serving-workers-plan.mjs';
import { createRecovery } from './serving-workers-recovery.mjs';
import {
  buildIdentityProblem,
  otherBuildApp,
  ownBuildCommit,
  publicationRun,
} from './serving-workers-identity.mjs';
import { playgroundStage } from './playground-stage.mjs';
import {
  assetBases,
  assetSample,
  verifyAssets,
} from './serving-worker-assets.mjs';
import { stampValue } from './serving-worker-stamp.mjs';
import { runGroup } from './serving-workers-process.mjs';
import { restore, SCHEDULES } from './serving-workers-restore.mjs';
import {
  sameVersions,
  sourceDecision,
  handUploadedBaselineAccepted,
  handUploadedSupersede,
  otherAppDecision,
  unreadableBaseline,
} from './serving-workers-baseline.mjs';
import {
  assertStampedBuild,
  buildCommit,
  compareProbe,
  htmlAssets,
  sealedAssets,
  smokeCandidate,
} from './serving-workers-smoke.mjs';

export {
  buildCommit,
  buildIdentityProblem,
  compareProbe,
  sameVersions,
  sourceDecision,
  handUploadedBaselineAccepted,
  htmlAssets,
  plan,
  restore,
  SERVING_WORKERS,
  servingPublicationHold,
  unreadableBaseline,
  withRetry,
};

const SHA = /^[0-9a-f]{40}$/;

/** `error` with `note` appended; a read-only message gets a wrapping error. */
function withNote(error, note) {
  const message = `${error.message}; ${note}`;
  try {
    error.message = message;
    if (error.message === message) return error;
  } catch {}
  return new Error(message, { cause: error });
}

/** Stop fence, credentials and source policy, checked before every mutation. */
export function admission(app, env, hold, mode = 'publish') {
  const required = mode === 'rehearse' ? 'rehearse' : 'enabled';
  if (env.SERVING_WORKERS_PUBLICATION !== required)
    return `stopped: SERVING_WORKERS_PUBLICATION is not ${required}`;
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID)
    return 'stopped: Cloudflare deploy credentials are not configured';
  if (hold) return `stopped: ${app} ${hold}`;
  return undefined;
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export async function publish(
  app,
  sha,
  outDir,
  {
    env = process.env,
    hold,
    receiptPath,
    fetchImpl = fetch,
    exec = runGroup,
    isAncestor,
    sleep = wait,
    mode = 'publish',
    supersede = '',
    artifact = {},
    run: runIdentity = {},
    config = appConfig(app),
    checkAdmission,
    checkRecovery,
    requireMatchingOrigin = false,
    guardPublisherWrites = false,
    uploadGate,
    now = Date.now,
    stageWindowMs = STAGE_WINDOW_MS,
    recoveryWindowMs = RECOVERY_WINDOW_MS,
    publisherCallMs = PUBLISHER_CALL_MS,
    publisherScript = 'scripts/ci/void-cf-publisher.mjs',
  } = {}
) {
  if (!['publish', 'rehearse'].includes(mode))
    throw new Error(`Unknown publication mode: ${mode}`);
  const receipt = {
    schema: 2,
    app,
    worker: config.worker,
    sourceSha: sha,
    mode,
    run: runIdentity,
    artifact,
    outcome: 'started',
    providerWriteStarted: false,
    admissionPending: false,
    steps: [],
  };
  const record = (step, detail = {}) => {
    receipt.steps.push({ step, at: new Date().toISOString(), ...detail });
    if (receiptPath)
      writeFileSync(
        `${receiptPath}.tmp`,
        `${JSON.stringify(receipt, null, 2)}\n`
      );
    if (receiptPath) renameSync(`${receiptPath}.tmp`, receiptPath);
  };
  const fence = async (intent) => {
    const stopped = admission(app, env, hold, mode);
    if (stopped) throw new Error(stopped);
    receipt.admissionPending = true;
    await checkAdmission?.(intent);
    receipt.admissionPending = false;
  };
  let observed;
  const cf = createCloudflare(env, fetchImpl, sleep, Boolean(checkAdmission), {
    onRead: (read) => {
      observed = read;
    },
  });
  const stageChecks =
    app === 'playground'
      ? playgroundStage({
          env,
          sha,
          config,
          guardPublisherWrites,
          fetchImpl,
          record,
        })
      : null;
  const get = (url, override = null, limits) =>
    probe(
      url,
      stageChecks?.override(override) ?? override,
      fetchImpl,
      sleep,
      limits
    );
  // The publisher and each cf call in it run under caps, so no write it
  // started can land after it was stopped (serving-workers-process.mjs).
  const publisher = async (args) =>
    JSON.parse(
      (
        await exec(process.execPath, [publisherScript, ...args], {
          env: {
            ...env,
            VOID_CF_CALL_TIMEOUT_MS: String(cfCallCap(publisherCallMs)),
          },
          timeout: publisherCallMs,
        })
      )
        .trim()
        .split('\n')
        .at(-1)
    );
  const [primary] = config.origins;
  let serving;
  const servingOnly = () => [{ version_id: serving, percentage: 100 }];
  const {
    steadyRead,
    settle,
    awaitChange,
    unconfirmed,
    restoreServing,
    recover,
    rollbackGuard,
  } = createRecovery({
    cf,
    worker: config.worker,
    sleep,
    now,
    record,
    servingOnly,
    sameVersions,
    checkRecovery,
    windowMs: recoveryWindowMs,
    lastObserved: () => observed,
    receipt,
    isAncestor,
  });
  const rejected = (operation) =>
    receipt.steps.some(
      (step) => step.step === 'write-rejected' && step.operation === operation
    );
  /** Name every write no read confirmed in the error that ends the publish. */
  const withUnconfirmed = (error) => {
    const unseen = receipt.steps.filter(
      (step) => step.step === 'write-unconfirmed'
    );
    if (!unseen.length || /write-unconfirmed/.test(error.message)) return error;
    return withNote(
      error,
      `${unseen
        .map(({ operation }) => `${operation} write may have landed unseen`)
        .join('; ')} (write-unconfirmed; check the deployment before retrying)`
    );
  };
  const { writeDeployment, restoreGuarded, writtenId, pending } =
    satelliteWrites({
      cf,
      worker: config.worker,
      app,
      sha,
      run: runIdentity,
      record,
      receipt,
      fence,
      recoveryFence: checkRecovery ?? fence,
      servingOnly,
      sameVersions,
      steadyRead,
      awaitChange,
      unconfirmed,
      rollbackGuard,
    });
  try {
    if (!SHA.test(sha))
      throw new Error('Supply the exact 40-hex production SHA');
    if (mode === 'rehearse' && supersede)
      throw new Error('A rehearsal cannot supersede the live build');
    await fence();
    const before = await cf.deployment(config.worker);
    if (before.versions.length !== 1 || before.versions[0].percentage !== 100)
      throw new Error(
        'serving deployment is split; another rollout is in progress'
      );
    serving = before.versions[0].version_id;
    receipt.rollbackVersion = serving;
    // A gated app publishes only while its mount answers as this app.
    await stageChecks?.before(serving);
    const liveInfo = await get(`${primary}/api/build-info`);
    await stageChecks?.preimage(liveInfo);
    const mountHeld = liveMountHeld(app, liveInfo, config);
    if (mountHeld) throw new Error(mountHeld);
    const live = buildCommit(liveInfo.body);
    const other = otherBuildApp(liveInfo.body, config.worker);
    const optional = (read) => read().catch(() => null);
    receipt.preimage = {
      deploymentId: before.id,
      servingVersion: serving,
      servingMessage: await optional(() =>
        cf.originMessage(config.worker, serving, app, live)
      ),
      latestVersion: await optional(() => cf.latestVersion(config.worker)),
      liveBuild: live,
      capturedAt: new Date().toISOString(),
    };
    const servingMessageMatches =
      !other &&
      SHA.test(live ?? '') &&
      Boolean(receipt.preimage.servingMessage?.split(/\s+/u).includes(live));
    const unreadable = unreadableBaseline(config, live, serving, {
      mode,
      supersede,
      guarded: guardPublisherWrites,
    });
    if (unreadable)
      record('unreadable-live-baseline-accepted', {
        servingVersion: serving,
        commit: unreadable.commit,
        reason: unreadable.reason,
      });
    let pinned = '';
    let accepted = false;
    if (requireMatchingOrigin && !servingMessageMatches && !unreadable) {
      const baseline = config.handUploadedBaseline;
      pinned = handUploadedSupersede(baseline, live, serving, mode);
      accepted = handUploadedBaselineAccepted(baseline, live, serving, other);
      if (!accepted)
        throw new Error(
          'The verification origin does not prove the active Worker version'
        );
      record('hand-uploaded-baseline-accepted', {
        live,
        servingVersion: serving,
        ...baseline,
      });
    }
    // A pinned unreadable Worker is judged by its recorded source commit.
    if (
      env.SERVING_OBSERVED_SHA &&
      (other ||
        !SHA.test(env.SERVING_OBSERVED_SHA) ||
        (unreadable?.commit ?? live) !== env.SERVING_OBSERVED_SHA)
    ) {
      throw new Error('Serving source differs from the observed live commit');
    }
    const decision = other
      ? otherAppDecision(other, accepted)
      : sourceDecision(
          unreadable ? unreadable.commit : live,
          sha,
          isAncestor,
          supersede || pinned
        );
    record('source', { live, deployment: before.id, ...decision });
    if (decision.action === 'skip') {
      receipt.outcome = 'current';
      record('done');
      return receipt;
    }
    if (decision.action === 'refuse') throw new Error(decision.reason);
    // The smoke ties each response and asset to the candidate's sealed build.
    assertStampedBuild(outDir, sha, config.worker);
    const sealed = sealedAssets(outDir);
    if (!sealed)
      throw new Error('refusing: the build output has no sealed assets');
    const { crons } = readJson(path.join(outDir, SCHEDULES));
    if (crons.length) {
      const scheduled = await cf.schedules(config.worker);
      if (JSON.stringify(scheduled) !== JSON.stringify(crons))
        throw new Error(
          `live schedules ${scheduled} differ from the emitted ${crons}`
        );
    }

    if ((await cf.deployment(config.worker)).id !== before.id)
      throw new Error('serving deployment changed before upload');
    await fence();
    const args = [
      'publish',
      '--build',
      outDir,
      '--worker',
      config.worker,
      '--message',
      `${app} ${sha}`,
      '--strict',
    ];
    receipt.providerWriteStarted = true;
    const upload = uploadGate
      ? await uploadGate(args, {
          before,
          serving,
          record,
          fence,
          verifyDeployment: async () => {
            if (
              (await cf.deployment(config.worker, { fresh: true })).id !==
              before.id
            )
              throw new Error('serving deployment changed during upload');
          },
        })
      : await publisher(args);
    const version = upload.versionId;
    receipt.version = version;
    record('upload', { version, previous: upload.previousVersionId });
    if (upload.previousVersionId !== serving)
      throw new Error(
        `serving moved to ${upload.previousVersionId} during upload`
      );

    if ((await cf.deployment(config.worker)).id !== before.id)
      throw new Error('serving deployment changed before staging');
    const stage = [
      { version_id: serving, percentage: 100 },
      { version_id: version, percentage: 0 },
    ];
    const stageMessage = `stage ${app} ${sha} at 0%`;
    const stageUnguarded = async () => {
      record('pending-write', { operation: 'stage', versions: stage });
      try {
        return await cf.deploy(
          config.worker,
          stage,
          stageMessage,
          (id) => record('provider-write', { operation: 'stage', id }),
          stageWindow
        );
      } catch (error) {
        if (!error.ambiguous && !writtenId('stage'))
          record('write-rejected', { operation: 'stage' });
        throw error;
      }
    };
    const base = mode === 'publish' && assetBases.get(app);
    const entries = new Set();
    const override = `${config.worker}="${version}"`;
    const stamp = stampValue(config.worker, version);
    let urls;
    const checkAssets = (stageWindow) =>
      verifyAssets({
        urls,
        stamp,
        override: stageWindow ? override : null,
        fetchImpl,
        sleep,
        now,
        stageWindow,
        record,
        summary: env.GITHUB_STEP_SUMMARY,
      });
    let smokeError;
    // One window covers stage admission, the stage write, its read-backs and
    // the smoke; the unstage below opens its own recovery window.
    const stageWindow = openWindow('stage', stageWindowMs, now);
    try {
      await fence();
      checkWindow(stageWindow, 'after stage admission');
      const staged = guardPublisherWrites
        ? await writeDeployment(
            'stage',
            stage,
            before.id,
            async (intent) => {
              await fence(intent);
              checkWindow(stageWindow, 'after stage admission');
            },
            stageWindow
          )
        : await stageUnguarded();
      record('stage', { deployment: staged.id });
      if (!sameVersions(staged.versions, stage))
        throw new Error('staged deployment does not match');
      const smoke = await smokeCandidate({
        origins: config.origins,
        probes: config.probes,
        candidateProbes: config.candidateProbes,
        expectedProbes: config.expectedProbes,
        sha,
        version,
        stamp,
        servingStamp: stampValue(config.worker, serving),
        override,
        queueAsset: base
          ? (url) => {
              // Other origins keep their own per-page checks.
              if (!url.startsWith(base + '/')) return false;
              entries.add(url);
              return true;
            }
          : undefined,
        get: stageChecks?.smokeGet(get, version) ?? get,
        sleep,
        sealed,
        limits: stageWindow,
      });
      receipt.buildIdentity = smoke.buildIdentity;
      const failures = [];
      const identity = buildIdentityProblem(receipt.buildIdentity, {
        app,
        worker: config.worker,
        sha,
        ref: runIdentity.ref,
        event: runIdentity.event,
        admitted: Boolean(checkAdmission),
        isAncestor,
      });
      if (identity) failures.push(identity);
      try {
        receipt.buildIdentity = JSON.parse(receipt.buildIdentity);
      } catch {}
      failures.push(...smoke.failures);
      record('smoke', {
        failures,
        ...(smoke.reprobes.length && { reprobes: smoke.reprobes }),
      });
      if (failures.length)
        throw new Error(`smoke failed: ${failures.join('; ')}`);
      if (base) {
        const previous = readJson(path.join(outDir, 'void-cf-receipt.json'))
          .previousAssets?.files;
        urls = assetSample(base, sealed.paths, entries, previous);
        await checkAssets(stageWindow);
      }
      await stageChecks?.qa(version, stageWindow);
    } catch (error) {
      smokeError = error;
    }
    let baselineId;
    try {
      await recover('unstage', async (limits) => {
        if (guardPublisherWrites) {
          if (pending('stage'))
            baselineId = await restoreGuarded('unstage', writtenId('stage'), {
              operation: 'stage',
              limits,
            });
          return;
        }
        const knownId = writtenId('stage');
        await restoreServing(`unstage ${app} ${sha}`, stage, limits, {
          operation: 'stage',
          knownId,
          ambiguous: pending('stage') && !knownId && !rejected('stage'),
        });
        await settle(servingOnly(), 'unstaged serving deployment', limits);
      });
    } catch (error) {
      // Report both: the stage failure and the state recovery left behind.
      throw smokeError ? withNote(smokeError, error.message) : error;
    }
    if (smokeError) throw withUnconfirmed(smokeError);
    receipt.latestIsNotServing = true;
    if (mode === 'rehearse') {
      receipt.outcome = 'rehearsed';
      record('done');
      return receipt;
    }

    // Public asset failures require operator attention after promotion.
    // Run outside both assignment recovery blocks, with no further writes.
    const finish = async () => {
      receipt.latestIsNotServing = false;
      if (urls) await checkAssets();
      receipt.outcome = 'published';
      record('verified');
      return receipt;
    };
    if (guardPublisherWrites) {
      const versions = [{ version_id: version, percentage: 100 }];
      try {
        const moved = await writeDeployment('assign', versions, baselineId);
        if (!sameVersions(moved.versions, versions))
          throw new Error('Assigned deployment does not match the candidate');
        await withRetry(
          async () => {
            const info = await get(`${primary}/api/build-info`);
            stageChecks?.candidate(info, version);
            if (
              info.status !== 200 ||
              ownBuildCommit(info.body, config.worker) !== sha
            )
              throw new Error(
                'Public origin does not serve the assigned build'
              );
          },
          // One fewer retry pays for the three 5 s controls outside the window.
          {
            attempts: stageChecks ? 11 : 12,
            delayMs: 5000,
            linear: true,
            sleep,
          }
        );
        await stageChecks?.post();
      } catch (error) {
        let failure = error;
        if (pending('assign'))
          await recover('rollback', (limits) =>
            restoreGuarded('rollback', writtenId('assign'), {
              operation: 'assign',
              limits,
            })
          ).catch((rollback) => {
            failure = withNote(failure, rollback.message);
          });
        throw withUnconfirmed(failure);
      }
      return await finish();
    }

    await fence();
    try {
      const moved = await publisher([
        'assign',
        '--worker',
        config.worker,
        '--version',
        version,
        '--expect-current',
        serving,
        '--build-info-url',
        `${primary}/api/build-info`,
        '--expect-build',
        sha,
      ]);
      record('assign', { served: moved.servedAfter });
    } catch (error) {
      let failure = error;
      // The assign subprocess may have written before it failed or was
      // stopped, so its write is ambiguous until a read shows it.
      await recover('rollback', (limits) =>
        restoreServing(
          `rollback ${app} ${sha}`,
          [{ version_id: version, percentage: 100 }],
          limits,
          { operation: 'assign', ambiguous: true }
        )
      ).catch((rollback) => {
        failure = withNote(failure, rollback.message);
      });
      throw withUnconfirmed(failure);
    }
    return await finish();
  } catch (error) {
    if (receipt.latestIsNotServing === false) {
      receipt.outcome = 'failed';
      record('error', { message: error.message, servingCandidate: true });
      throw error;
    }
    receipt.outcome = uncertainPublication(receipt, guardPublisherWrites)
      ? 'uncertain'
      : 'failed';
    // An uncertain publication may have left the candidate serving.
    if (receipt.outcome === 'uncertain') delete receipt.latestIsNotServing;
    else if (receipt.version || uploadedVersionMayExist(receipt))
      receipt.latestIsNotServing = true;
    record('error', { message: error.message });
    throw error;
  }
}

function gitAncestor(ancestor, descendant) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'plan') {
    const only = args[1] && args[1] !== 'all' ? args[1] : undefined;
    admitServingRelease(process.env, only, args[0]);
    const policy = await import('./production-publication-policy.ts');
    const stale = (await plan(args[0], { only })).filter(
      (app) =>
        !servingPublicationHold(app, policy, {
          ref: process.env.GITHUB_REF,
          source: args[0],
        })
    );
    console.log(`stale: ${stale.join(', ') || 'none'}`);
    // One matrix leg per app: every leg waits for every build, so all of them
    // reach the release environment together and one approval admits the round.
    const matrix = stale.map((app) => ({
      app,
      artifact: SERVING_WORKERS[app].artifact(args[0]),
    }));
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `apps=${JSON.stringify(stale)}\nmatrix=${JSON.stringify(matrix)}\n`
      );
  } else if (mode === 'restore') {
    const [app, sha, artifactDir, outDir] = args;
    restore(app, sha, artifactDir, outDir);
  } else if (mode === 'publish') {
    const [app, sha, outDir] = args;
    if (!existsSync(outDir ?? ''))
      throw new Error('publish needs the restored cf Build Output');
    const policy = await import('./production-publication-policy.ts');
    const result = await publish(app, sha, outDir, {
      ...servingReleaseFences(process.env, sha),
      hold: servingPublicationHold(app, policy, {
        ref: process.env.GITHUB_REF,
        source: sha,
      }),
      // RUNNER_TEMP is per-job; elsewhere use a private directory, never a
      // predictable path in the shared temp dir.
      receiptPath: path.join(
        process.env.RUNNER_TEMP ||
          mkdtempSync(path.join(tmpdir(), 'serving-workers-')),
        `${app}-serving-publication.json`
      ),
      isAncestor: gitAncestor,
      mode: process.env.SERVING_MODE || 'publish',
      supersede: process.env.SERVING_SUPERSEDE || '',
      artifact: {
        name: process.env.ARTIFACT_NAME || null,
        sha256: process.env.ARTIFACT_SHA256 || null,
      },
      run: publicationRun(process.env),
    });
    console.log(
      `${app}: ${result.outcome}${result.version ? ` ${result.version}` : ''}; rollback ${result.rollbackVersion}`
    );
  } else {
    throw new Error('Usage: serving-workers.mjs <plan|restore|publish> ...');
  }
}
