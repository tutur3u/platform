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
//   the public build, and restores the captured version on any failure.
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
  SERVING_WORKERS,
  servingPublicationHold,
} from './serving-workers-apps.mjs';
import {
  satelliteWrites,
  uncertainPublication,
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
import { createRecovery } from './serving-workers-recovery.mjs';
import { stampValue } from './serving-worker-stamp.mjs';
import { runGroup } from './serving-workers-process.mjs';
import { restore, SCHEDULES } from './serving-workers-restore.mjs';
import { unreadableBaseline } from './serving-workers-baseline.mjs';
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
  compareProbe,
  htmlAssets,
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

/** Skip when live already serves the source; refuse anything but a fast-forward. */
export function sourceDecision(live, sha, isAncestor, supersede = '') {
  if (!SHA.test(live ?? ''))
    return { action: 'refuse', reason: 'live build identity unreadable' };
  if (live === sha)
    return { action: 'skip', reason: 'live already serves the source' };
  if (!isAncestor(live, sha)) {
    // An ACKed catch-up names the exact off-branch build it replaces; a live
    // build that already contains the source is never replaced.
    if (supersede && supersede === live && !isAncestor(sha, live))
      return { action: 'publish', superseded: live };
    return {
      action: 'refuse',
      reason: `live ${live} is not an ancestor of ${sha}`,
    };
  }
  return { action: 'publish' };
}

/**
 * A candidate's build-info must name a production build: a build without the
 * PLATFORM_BUILD_* environment reports environment/refName "local".
 */
export function buildIdentityProblem(body) {
  let info;
  try {
    info = JSON.parse(body);
  } catch {
    return 'build-info is not JSON';
  }
  if (info.environment !== undefined && info.environment !== 'production')
    return `build-info environment is ${info.environment}, not production`;
  if (
    info.refName !== undefined &&
    !['production', 'main'].includes(info.refName)
  )
    return `build-info refName is ${info.refName}`;
  return undefined;
}

export function sameVersions(actual, expected) {
  const shape = (list) =>
    JSON.stringify(
      [...list]
        .map(({ version_id, percentage }) => [version_id, percentage])
        .sort()
    );
  return shape(actual) === shape(expected);
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** Apps whose public build is not the production SHA yet. */
export async function plan(
  sha,
  { only, fetchImpl = fetch, sleep = wait } = {}
) {
  const apps = only
    ? [[only, appConfig(only)]]
    : Object.entries(SERVING_WORKERS);
  const stale = [];
  for (const [app, { origins }] of apps) {
    const info = await probe(
      `${origins[0]}/api/build-info`,
      null,
      fetchImpl,
      sleep
    ).catch(() => null);
    if (buildCommit(info?.body ?? '') !== sha) stale.push(app);
  }
  return stale;
}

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
    await checkAdmission?.(intent);
  };
  let observed;
  const cf = createCloudflare(env, fetchImpl, sleep, Boolean(checkAdmission), {
    onRead: (read) => {
      observed = read;
    },
  });
  const get = (url, override = null, limits) =>
    probe(url, override, fetchImpl, sleep, limits);
  // The publisher runs in its own process group under a cap, and each cf
  // call inside it under a shorter one, so no write it started can land
  // after it was stopped (serving-workers-process.mjs).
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
    const live = buildCommit((await get(`${primary}/api/build-info`)).body);
    const optional = (read) => read().catch(() => null);
    receipt.preimage = {
      deploymentId: before.id,
      servingVersion: serving,
      servingMessage: await optional(() =>
        cf.versionMessage(config.worker, serving)
      ),
      latestVersion: await optional(() => cf.latestVersion(config.worker)),
      liveBuild: live,
      capturedAt: new Date().toISOString(),
    };
    const servingMessageMatches =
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
    if (requireMatchingOrigin && !servingMessageMatches && !unreadable) {
      const baseline = config.handUploadedBaseline;
      const accepted =
        SHA.test(live ?? '') &&
        baseline &&
        live === baseline.commit &&
        (!baseline.versionId || serving === baseline.versionId) &&
        typeof baseline.reason === 'string' &&
        baseline.reason.trim().length > 0;
      if (!accepted) {
        throw new Error(
          'The verification origin does not prove the active Worker version'
        );
      }
      record('hand-uploaded-baseline-accepted', {
        live,
        servingVersion: serving,
        reason: baseline.reason,
      });
    }
    // A pinned unreadable Worker is judged by its recorded source commit.
    const decision = sourceDecision(
      unreadable ? unreadable.commit : live,
      sha,
      isAncestor,
      supersede
    );
    record('source', { live, deployment: before.id, ...decision });
    if (decision.action === 'skip') {
      receipt.outcome = 'current';
      record('done');
      return receipt;
    }
    if (decision.action === 'refuse') throw new Error(decision.reason);
    // The smoke attributes every response to the candidate by its build
    // stamp and every referenced asset to the sealed build output.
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
        stamp: stampValue(config.worker, version),
        override: `${config.worker}="${version}"`,
        get,
        sleep,
        sealed,
        limits: stageWindow,
      });
      receipt.buildIdentity = smoke.buildIdentity;
      const failures = [];
      const identity = buildIdentityProblem(receipt.buildIdentity);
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

    if (guardPublisherWrites) {
      const versions = [{ version_id: version, percentage: 100 }];
      try {
        const moved = await writeDeployment('assign', versions, baselineId);
        if (!sameVersions(moved.versions, versions))
          throw new Error('Assigned deployment does not match the candidate');
        await withRetry(
          async () => {
            const info = await get(`${primary}/api/build-info`);
            if (info.status !== 200 || buildCommit(info.body) !== sha)
              throw new Error(
                'Public origin does not serve the assigned build'
              );
          },
          { attempts: 12, delayMs: 5000, linear: true, sleep }
        );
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
      receipt.outcome = 'published';
      receipt.latestIsNotServing = false;
      record('verified');
      return receipt;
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
    receipt.outcome = 'published';
    receipt.latestIsNotServing = false;
    record('verified');
    return receipt;
  } catch (error) {
    receipt.outcome = uncertainPublication(receipt, guardPublisherWrites)
      ? 'uncertain'
      : 'failed';
    // An uncertain publication may have left the candidate serving.
    if (receipt.outcome === 'uncertain') delete receipt.latestIsNotServing;
    else if (receipt.version) receipt.latestIsNotServing = true;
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
        !servingPublicationHold(app, policy, { ref: process.env.GITHUB_REF })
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
      run: {
        id: process.env.GITHUB_RUN_ID || null,
        attempt: process.env.GITHUB_RUN_ATTEMPT || null,
        event: process.env.GITHUB_EVENT_NAME || null,
      },
    });
    console.log(
      `${app}: ${result.outcome}${result.version ? ` ${result.version}` : ''}; rollback ${result.rollbackVersion}`
    );
  } else {
    throw new Error('Usage: serving-workers.mjs <plan|restore|publish> ...');
  }
}
