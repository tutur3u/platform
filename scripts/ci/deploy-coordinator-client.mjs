// GitHub Actions client for the deployment coordinator
// (apps/docs/build/devops/deployment-coordinator.mdx). Phases:
//   begin     register the deploy job, wait for a grant, start a heartbeat
//   check     before a provider effect: fail in enforce mode if the lease lapsed
//   finish    stop the heartbeat and report the job outcome
// DEPLOY_COORDINATOR_MODE selects off (default), observe or enforce.
import {
  allowTasksRecovery,
  isTasksRecoveryContext,
} from './tasks-coordinator-recovery.mjs';
import { spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildCasProof,
  createQualifiedAncestry,
} from './deploy-coordinator-cas.mjs';
import {
  ancestryHeaders,
  createAncestryRetry,
  isAncestryUnconfirmed,
  oneLine,
} from './deploy-coordinator-ancestry.mjs';
import { coordinatorRequest } from './deploy-coordinator-request.mjs';
import {
  checkForwardLease,
  checkRequestBody,
  isClaimDecision,
  leaseDeadline,
  matchesProductionGrant,
  requiresGrant,
  validGrant,
  validGrantRef,
} from './deploy-coordinator-grant-policy.mjs';

export const AUDIENCE = 'tuturuuu-deploy-coordinator';
export const LIMITS = {
  attempts: 3,
  // Claims back off from 30 seconds to three minutes.
  minPollSeconds: 30,
  maxPollSeconds: 180,
  // A failed heartbeat retries before the ten-minute lease lapses.
  heartbeatSeconds: 240,
  heartbeatRetrySeconds: 60,
  leaseSeconds: 600,
  maxHeartbeatMinutes: 90,
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

class AdmissionBlocked extends Error {}

function warnBypass(log, reason) {
  const escaped = String(reason)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  log(
    `::warning title=Deployment coordinator bypass::${escaped}; publishing without a grant.`
  );
}

const isUpskiiProduction = (config) =>
  config.project === 'upskii' && config.environment === 'production';

export const qualifiedAncestry = createQualifiedAncestry(AdmissionBlocked);

export function readConfig(env) {
  const mode = ['observe', 'enforce'].includes(env.DEPLOY_COORDINATOR_MODE)
    ? env.DEPLOY_COORDINATOR_MODE
    : 'off';
  if (
    env.DC_PROJECT === 'desktop-beta' &&
    (mode !== 'enforce' || env.DC_ENVIRONMENT !== 'production')
  )
    throw new AdmissionBlocked('Desktop requires production enforcement');
  const defaultWait = env.DC_ENVIRONMENT === 'production' ? 60 : 30;
  const maxWait = Number.parseInt(env.DC_MAX_WAIT_MINUTES, 10);
  const workerId = `${env.GITHUB_RUN_ID || 'local'}:${env.GITHUB_RUN_ATTEMPT || '1'}:${env.GITHUB_JOB || 'job'}`;
  return {
    mode,
    origin: (env.DEPLOY_COORDINATOR_ORIGIN || '').replace(/\/+$/, ''),
    project: env.DC_PROJECT || '',
    environment: env.DC_ENVIRONMENT || '',
    lane: env.DC_LANE || '',
    sha: env.DC_SHA || '',
    candidateSha: env.GITHUB_SHA || '',
    liveSha: env.DC_UPSKII_LIVE_SHA || '',
    deploymentId: env.DC_DEPLOYMENT_ID || '',
    failureSafe: env.DC_UPSKII_FAILURE_SAFE === 'true',
    satelliteReceipt: env.DC_SATELLITE_RECEIPT || '',
    publicationReceipt:
      env.RUNNER_TEMP &&
      env.GITHUB_REF?.startsWith('refs/tags/release/') &&
      /^[a-z0-9-]+$/u.test(env.DC_PROJECT ?? '')
        ? `${env.RUNNER_TEMP}/${env.DC_PROJECT}-serving-publication.json`
        : null,
    releaseRef: env.GITHUB_REF,
    plan: env.DC_PLAN_DIGEST
      ? {
          source: env.DC_PLAN_SOURCE || 'affected-planner',
          digest: env.DC_PLAN_DIGEST,
          url: env.DC_PLAN_URL || null,
        }
      : null,
    maxWaitMs:
      clamp(Number.isFinite(maxWait) ? maxWait : defaultWait, 1, 60) * 60_000,
    jobStatus: env.DC_JOB_STATUS || '',
    url: env.DC_URL || null,
    artifact: env.DC_ARTIFACT_ID
      ? {
          kind: env.DC_ARTIFACT_KIND || 'provider',
          id: env.DC_ARTIFACT_ID,
          digest: env.DC_ARTIFACT_DIGEST || null,
        }
      : null,
    stateFile:
      env.DC_STATE_FILE ||
      `${env.RUNNER_TEMP || '/tmp'}/deploy-coordinator-${env.DC_PROJECT}-${env.DC_ENVIRONMENT}-${encodeURIComponent(workerId)}.json`,
    workerId,
  };
}

export function createClient({
  env,
  fetch,
  sleep,
  log,
  git,
  requestTimeoutMs = 15_000,
  strictResponse = false,
  onStop = () => {},
}) {
  const config = readConfig(env);
  const base = `${config.origin}/v1/projects/${encodeURIComponent(config.project)}/environments/${encodeURIComponent(config.environment)}`;

  async function idToken(budget) {
    const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
    const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    if (!url || !bearer) return null;
    const response = await request(
      `${url}${url.includes('?') ? '&' : '?'}audience=${AUDIENCE}`,
      { method: 'GET', headers: { Authorization: `Bearer ${bearer}` } },
      false,
      budget
    );
    return response.ok && typeof response.body?.value === 'string'
      ? response.body.value
      : null;
  }

  const request = (url, init, strict = false, budget) => {
    const remaining = budget ? budget.remaining() : requestTimeoutMs;
    if (!(remaining > 0))
      throw new AdmissionBlocked('Lease check deadline or fence reached.');
    return coordinatorRequest(url, init, {
      fetch,
      sleep,
      attempts: budget ? 1 : LIMITS.attempts,
      timeoutMs: Math.min(requestTimeoutMs, remaining),
      strictResponse: strict,
    });
  };
  async function ciRequest(path, init, budget) {
    const token = await idToken(budget);
    if (!token) return { ok: false, status: 0, body: { error: 'NO_ID_TOKEN' } };
    const response = await request(
      `${base}${path}`,
      {
        ...init,
        headers: {
          ...init.headers,
          Authorization: `Bearer ${token}`,
          ...(init.body && { 'Content-Type': 'application/json' }),
        },
      },
      strictResponse,
      budget
    );
    if (response.body?.error === 'STOPPED') onStop();
    return response;
  }

  async function proof() {
    const ready = await ciRequest('/ready', { method: 'GET' });
    if (!ready.ok)
      throw new AdmissionBlocked(
        `Qualification lookup failed (${describe(ready)})`
      );
    return qualifiedAncestry(
      {
        candidateSha: config.candidateSha,
        liveSha: config.liveSha,
        recordedSha: ready.body?.currentSha,
        queuedShas: ready.body?.queuedShas,
      },
      git
    );
  }

  const post = (path, body, headers) =>
    ciRequest(path, { method: 'POST', body: JSON.stringify(body), headers });
  const forwardCheck = (path, body, options) =>
    checkForwardLease({
      ...options,
      sleep,
      send: (budget) =>
        ciRequest(
          path,
          {
            method: 'POST',
            body: JSON.stringify(body),
            headers: ancestryHeaders({ env, config }),
          },
          budget
        ),
    });
  const casProof = () =>
    buildCasProof({
      env,
      config,
      readReady: () => ciRequest('/ready', { method: 'GET' }),
    });
  const ancestry = (cas) => ancestryHeaders({ env, config, cas });
  return { config, post, forwardCheck, proof, casProof, ancestry, log };
}

const describe = (response) =>
  `${response.status} ${response.body?.error ?? ''} ${response.body?.message ?? ''}`.trim();

// Returns { publish, deploymentId, grant }. publish is false only in enforce
// mode when the coordinator durably answered superseded, held or terminal.
export async function begin(
  client,
  { now, sleep, startHeartbeat, writeState }
) {
  const { config, post, log } = client;
  const enforce = config.mode === 'enforce';
  const strictQueue = enforce && config.environment === 'production';
  const proceed = (reason, deploymentId = '') => {
    if (requiresGrant(config)) throw new AdmissionBlocked(reason);
    if (reason && config.environment === 'production') warnBypass(log, reason);
    else if (reason)
      log(`Deploy coordinator: ${reason}; publishing without it.`);
    return { publish: true, deploymentId, grant: null };
  };
  if (config.mode === 'off') return proceed('');
  if (!/^https:\/\/[^/]+/.test(config.origin))
    return proceed('DEPLOY_COORDINATOR_ORIGIN is not an https origin');
  if (!config.project || !config.environment)
    return proceed('project and environment inputs are required');
  const qualified = isUpskiiProduction(config);
  if (qualified && !/^sha256:[0-9a-f]{64}$/.test(config.artifact?.digest ?? ''))
    return proceed(
      'Upskii qualification requires an exact sealed artifact digest'
    );
  let cas;
  if (!qualified && client.casProof) {
    try {
      cas = await client.casProof();
    } catch (error) {
      return proceed(`CAS verification failed (${error.message})`);
    }
  }
  const body = {
    plan: config.plan,
    ...(qualified && { artifact: config.artifact }),
    ...cas,
  };
  if (config.environment === 'preview') {
    body.sha = config.sha;
    body.lane = config.lane;
  }
  const deadline = now() + config.maxWaitMs;
  const headers = client.ancestry?.(cas);
  const confirmed = createAncestryRetry({ now, sleep, log });
  const created = await confirmed(
    () => post('/deployments', body, headers),
    deadline
  );
  if (!created.ok || typeof created.body?.deployment?.id !== 'string')
    return proceed(`registration failed (${describe(created)})`);
  const deployment = created.body.deployment;
  const id = deployment.id;
  if (requiresGrant(config) && !/^[a-f0-9-]{36}$/u.test(id))
    throw new AdmissionBlocked('Missing production deployment ID');
  log(`Deploy coordinator: registered ${id} (${deployment.status}).`);
  const skip = (decision) => {
    if (!enforce && config.environment === 'production')
      return proceed(decision, id);
    log(
      `Deploy coordinator: ${decision}; ${enforce ? 'skipping publication' : 'observe mode publishes anyway'}.`
    );
    return { publish: !enforce, deploymentId: id, grant: null };
  };
  if (deployment.status === 'superseded')
    return skip('superseded by a newer run');

  // Publishing without a grant closes the registered deployment first, so the
  // coordinator never shows it queued after an uncoordinated publish.
  const uncoordinated = async (reason) => {
    if (requiresGrant(config)) throw new AdmissionBlocked(reason);
    await post(`/deployments/${id}/skip`, {
      reason: 'PUBLISHED_UNCOORDINATED',
    });
    return proceed(reason, id);
  };

  let backoffSeconds = LIMITS.minPollSeconds;
  let sawBusy = false;
  const block = async (reason) => {
    const skipped = await post(`/deployments/${id}/skip`, { reason }).catch(
      () => null
    );
    if (skipped?.body?.status === 'superseded')
      return skip('superseded by a newer run');
    throw new AdmissionBlocked(reason);
  };
  for (;;) {
    let proof;
    if (qualified) {
      try {
        proof = await client.proof();
      } catch (error) {
        return uncoordinated(error.message);
      }
    }
    const claim = {
      workerId: config.workerId,
      ...(proof && { proof }),
      ...cas,
    };
    const claimed = await confirmed(
      () => post(`/deployments/${id}/claim`, claim, headers),
      deadline
    );
    if (!claimed.ok || !isClaimDecision(claimed.body?.decision)) {
      if (
        enforce &&
        ((claimed.status === 409 && claimed.body?.error === 'STALE_GRANT') ||
          (claimed.status === 403 && claimed.body?.error === 'NOT_DESCENDANT'))
      ) {
        return block(
          claimed.body?.error === 'STALE_GRANT'
            ? 'STALE_LIVE_SHA'
            : isAncestryUnconfirmed(claimed)
              ? 'ANCESTRY_UNCONFIRMED'
              : 'NOT_DESCENDANT'
        );
      }
      if (sawBusy) return block('QUEUE_CLAIM_UNAVAILABLE');
      return uncoordinated(`claim failed (${describe(claimed)})`);
    }
    const answer = claimed.body;
    if (answer.decision === 'granted') {
      let stateWritten = false;
      try {
        if (
          !validGrant(answer.grant, now()) ||
          !matchesProductionGrant(config, answer.grant, id)
        )
          throw new Error('Invalid grant');
        writeState({
          deploymentId: id,
          grant: answer.grant,
          base: config.origin,
        });
        stateWritten = true;
        await startHeartbeat();
      } catch (error) {
        if (enforce && !stateWritten && validGrantRef(answer.grant)) {
          const { attemptId, epoch } = answer.grant;
          const abandoned = await post(`/deployments/${id}/complete`, {
            grant: { attemptId, epoch },
            outcome: 'failed',
            failureReason: 'LEASE_SETUP_FAILED',
          }).catch(() => null);
          if (!abandoned?.ok)
            log('Deploy coordinator: failed to release the unused lease.');
        }
        if (enforce)
          throw new AdmissionBlocked('LEASE_SETUP_FAILED', { cause: error });
        return proceed('lease setup failed', id);
      }
      log(
        `Deploy coordinator: granted epoch ${answer.grant.epoch} until ${answer.grant.leaseDeadline}.`
      );
      return { publish: true, deploymentId: id, grant: answer.grant };
    }
    if (answer.decision === 'superseded')
      return skip('superseded by a newer run');
    if (answer.decision === 'terminal')
      return skip(`deployment is ${answer.status}`);
    if (answer.decision === 'held') {
      if (!enforce) return uncoordinated('lane is held after a rollback');
      await post(`/deployments/${id}/skip`, { reason: 'SKIPPED_HELD' });
      return skip('lane is held after a rollback');
    }
    if (strictQueue && answer.decision === 'stopped')
      return block('PRODUCTION_STOPPED');
    if (strictQueue && answer.decision === 'wait') sawBusy = true;
    // wait or stopped
    if (!enforce) return uncoordinated(`lane busy (${answer.decision})`);
    const retryAfter = Number.isFinite(answer.retryAfterSeconds)
      ? answer.retryAfterSeconds
      : 0;
    const delay =
      clamp(
        Math.max(retryAfter, backoffSeconds),
        LIMITS.minPollSeconds,
        LIMITS.maxPollSeconds
      ) * 1000;
    backoffSeconds = Math.min(backoffSeconds * 2, LIMITS.maxPollSeconds);
    if (now() + delay > deadline) {
      if (strictQueue) return block('PRODUCTION_QUEUE_TIMEOUT');
      return uncoordinated(`still ${answer.decision} after the wait limit`);
    }
    log(
      `Deploy coordinator: ${answer.decision}; retrying in ${delay / 1000}s.`
    );
    await sleep(delay);
  }
}

// Resume the same run attempt's grant without passing grant material between jobs.
export async function attach(client, { now, writeState, startHeartbeat }) {
  const { config, post } = client;
  if (config.mode === 'off') return;
  if (
    !isUpskiiProduction(config) ||
    !/^[0-9a-f-]{36}$/.test(config.deploymentId)
  )
    throw new AdmissionBlocked('INVALID_DEPLOYMENT_HANDOFF');
  if (!/^https:\/\/[^/]+/.test(config.origin))
    throw new AdmissionBlocked('DEPLOY_COORDINATOR_ORIGIN must be HTTPS');
  const response = await post(`/deployments/${config.deploymentId}/attach`, {});
  if (
    !response.ok ||
    !validGrant(response.body, now()) ||
    response.body.jobId !== config.deploymentId ||
    response.body.targetLockId !== 'upskii:production:default'
  )
    throw new AdmissionBlocked(
      `Deployment handoff failed (${describe(response)})`
    );
  writeState({
    deploymentId: config.deploymentId,
    grant: response.body,
    base: config.origin,
  });
  await startHeartbeat();
}

// Background loop: extends the lease until finish removes the state file, the
// lease is refused, or the attempt ceiling passes. A refusal is recorded so
// `check` can fence later provider effects.
export async function heartbeat(
  client,
  { now, sleep, readState, markFenced, renewed }
) {
  const started = now();
  let lastSuccess = started;
  let delaySeconds = LIMITS.heartbeatSeconds;
  for (;;) {
    await sleep(delaySeconds * 1000);
    const state = readState();
    if (!state) return 'finished';
    if (now() - started >= LIMITS.maxHeartbeatMinutes * 60_000) {
      markFenced('MAX_ATTEMPT_REACHED');
      return 'ceiling';
    }
    const response = await client.post(
      `/deployments/${state.deploymentId}/heartbeat`,
      {
        grant: { attemptId: state.grant.attemptId, epoch: state.grant.epoch },
      }
    );
    if (response.status === 409 || response.status === 403) {
      markFenced(response.body?.error ?? 'REFUSED');
      return 'fenced';
    }
    if (response.ok) {
      lastSuccess = now();
      if (
        renewed &&
        validGrant(response.body, lastSuccess) &&
        leaseDeadline(state, response.body) >
          Date.parse(state.grant.leaseDeadline)
      ) {
        renewed(response.body);
      }
    } else if (now() - lastSuccess > LIMITS.leaseSeconds * 1000) {
      markFenced('LEASE_LAPSED');
      return 'fenced';
    }
    delaySeconds = response.ok
      ? LIMITS.heartbeatSeconds
      : LIMITS.heartbeatRetrySeconds;
  }
}

export function confirmedPreWriteFailure(config) {
  if (!config.publicationReceipt || config.jobStatus !== 'failure')
    return false;
  try {
    const receipt = JSON.parse(readFileSync(config.publicationReceipt, 'utf8'));
    return (
      receipt.schema === 2 &&
      receipt.mode === 'publish' &&
      receipt.outcome === 'failed' &&
      receipt.providerWriteStarted === false &&
      receipt.admissionPending === false &&
      receipt.app === config.project &&
      receipt.sourceSha === config.candidateSha &&
      receipt.run?.ref === config.releaseRef &&
      receipt.run.event === 'workflow_dispatch' &&
      receipt.run.attempt === '1' &&
      config.workerId.startsWith(`${receipt.run.id}:1:`) &&
      receipt.steps?.at(-1)?.step === 'error'
    );
  } catch {
    return false;
  }
}

export async function finish(
  client,
  { readState, removeState, stopHeartbeat }
) {
  const state = readState();
  stopHeartbeat(state);
  removeState();
  if (!state?.grant) return null;
  let outcome = client.config.jobStatus === 'success' ? 'succeeded' : 'failed';
  let satelliteOutcome;
  if (client.config.satelliteReceipt) {
    try {
      const receipt = JSON.parse(
        readFileSync(client.config.satelliteReceipt, 'utf8')
      );
      if (
        receipt.app === client.config.project &&
        receipt.sourceSha === client.config.candidateSha &&
        ['published', 'current', 'failed', 'uncertain'].includes(
          receipt.outcome
        )
      )
        satelliteOutcome = receipt.outcome;
    } catch {}
    outcome = ['published', 'current'].includes(satelliteOutcome)
      ? 'succeeded'
      : 'failed';
  }
  const response = await client.post(
    `/deployments/${state.deploymentId}/complete`,
    {
      grant: { attemptId: state.grant.attemptId, epoch: state.grant.epoch },
      outcome,
      url: client.config.url,
      artifact: client.config.artifact,
      failureReason:
        outcome === 'failed'
          ? client.config.satelliteReceipt && satelliteOutcome !== 'failed'
            ? 'PUBLISH_OUTCOME_UNKNOWN'
            : confirmedPreWriteFailure(client.config)
              ? 'FAILED_BEFORE_WRITE'
              : 'JOB_FAILED'
          : null,
      ...(client.config.satelliteReceipt && {
        failureSafe: satelliteOutcome === 'failed',
      }),
      ...(isUpskiiProduction(client.config) && {
        failureSafe: client.config.failureSafe,
      }),
    }
  );
  client.log(
    response.ok
      ? `Deploy coordinator: recorded ${response.body?.status ?? outcome}.`
      : `Deploy coordinator: completion not recorded (${describe(response)}).`
  );
  return outcome;
}

async function main(phase) {
  const env = process.env;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const client = createClient({
    env,
    fetch,
    sleep,
    log: (line) => console.log(line),
    requestTimeoutMs: phase === 'check-tasks-recovery' ? 3000 : undefined,
    strictResponse: phase === 'check-tasks-recovery',
    onStop: () => writeFileSync(stoppedFile, 'STOPPED', { mode: 0o600 }),
  });
  const { stateFile } = client.config;
  const renewalFile = `${stateFile}.renewal`;
  const fencedFile = `${stateFile}.fenced`;
  const stoppedFile = `${stateFile}.stopped`;
  if (phase !== 'finish' && existsSync(stoppedFile))
    throw new AdmissionBlocked(
      'Deploy coordinator refused the lease (STOPPED); do not start a provider effect.'
    );
  const readState = () =>
    existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null;
  const output = (name, value) => {
    if (env.GITHUB_OUTPUT)
      appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
  };
  const lease = {
    now: Date.now,
    sleep,
    writeState: (state) =>
      writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 }),
    startHeartbeat: async () => {
      const child = spawn(
        process.execPath,
        [fileURLToPath(import.meta.url), 'heartbeat'],
        {
          detached: true,
          stdio: 'ignore',
          env,
        }
      );
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
      const state = readState();
      writeFileSync(stateFile, JSON.stringify({ ...state, pid: child.pid }), {
        mode: 0o600,
      });
    },
  };
  if (phase === 'detach') {
    if (client.config.mode !== 'off' && isUpskiiProduction(client.config)) {
      rmSync(stateFile, { force: true });
      rmSync(renewalFile, { force: true });
      rmSync(fencedFile, { force: true });
    }
  } else if (phase === 'attach') {
    try {
      await attach(client, lease);
    } catch (error) {
      if (client.config.mode === 'enforce') throw error;
      client.log(
        `Deploy coordinator: ${error.message}; observe mode continues.`
      );
    }
  } else if (phase === 'begin') {
    const result = await begin(client, lease);
    if (client.config.mode === 'enforce' && result.publish && !result.grant) {
      if (requiresGrant(client.config))
        throw new AdmissionBlocked('Missing production grant');
      writeFileSync(stateFile, JSON.stringify({ bypass: true }), {
        mode: 0o600,
      });
    }
    output('publish', String(result.publish));
    output('deployment-id', result.deploymentId);
  } else if (phase === 'heartbeat') {
    await heartbeat(client, {
      now: Date.now,
      sleep,
      readState,
      markFenced: (code) => writeFileSync(fencedFile, code),
      renewed: (grant) => {
        const tmp = `${renewalFile}.${process.pid}`;
        writeFileSync(tmp, JSON.stringify(grant), { mode: 0o600 });
        renameSync(tmp, renewalFile);
      },
    });
  } else if (phase === 'check' || phase === 'check-tasks-recovery') {
    const recovery = phase === 'check-tasks-recovery';
    if (recovery && !isTasksRecoveryContext(client.config)) {
      throw new AdmissionBlocked(
        'Tasks recovery requires its enforced production coordinator'
      );
    }
    let code = existsSync(fencedFile) ? readFileSync(fencedFile, 'utf8') : null;
    if (recovery && code === 'LEASE_LAPSED') code = null;
    if (!code && client.config.mode === 'enforce') {
      const state = readState();
      if (state?.grant) {
        const { attemptId, epoch } = state.grant;
        const intent = env.DC_SATELLITE_WRITE
          ? JSON.parse(env.DC_SATELLITE_WRITE)
          : null;
        const body = checkRequestBody({
          attemptId,
          epoch,
          intent,
          recovery,
          env,
        });
        const path = `/deployments/${state.deploymentId}/check`;
        const response = body.requireLatest
          ? await client.forwardCheck(path, body, {
              deadline: leaseDeadline(
                state,
                existsSync(renewalFile)
                  ? JSON.parse(readFileSync(renewalFile, 'utf8'))
                  : null
              ),
              fenced: () =>
                !existsSync(stateFile) ||
                existsSync(stoppedFile) ||
                existsSync(fencedFile),
            })
          : await client.post(path, body);
        if (existsSync(stoppedFile))
          throw new AdmissionBlocked(
            'Deploy coordinator refused the lease (STOPPED); do not start a provider effect.'
          );
        if (allowTasksRecovery(phase, response)) return;
        if (body.requireLatest && existsSync(fencedFile))
          throw new AdmissionBlocked('Deploy coordinator lease fenced.');
        const confirmed = response.body;
        if (
          !response.ok ||
          !validGrant(confirmed, Date.now()) ||
          !matchesProductionGrant(
            client.config,
            confirmed,
            state.deploymentId
          ) ||
          confirmed.attemptId !== attemptId ||
          confirmed.epoch !== epoch ||
          (intent && confirmed.pendingWriteId !== intent.requestId)
        )
          code =
            confirmed?.error === 'STOPPED' ? 'STOPPED' : 'LEASE_NOT_CONFIRMED';
      } else if (requiresGrant(client.config) || state?.bypass !== true) {
        code = 'LEASE_STATE_MISSING';
      }
    }
    if (!code) return;
    const message = `Deploy coordinator refused the lease (${code}); do not start a provider effect.`;
    if (client.config.mode === 'enforce') {
      console.error(message);
      process.exitCode = 1;
    } else console.log(`${message} Observe mode continues.`);
  } else if (phase === 'finish') {
    if (client.config.mode === 'off') return;
    await finish(client, {
      readState,
      removeState: () => {
        rmSync(stateFile, { force: true });
        rmSync(renewalFile, { force: true });
      },
      stopHeartbeat: (state) => {
        rmSync(fencedFile, { force: true });
        if (state?.pid) {
          try {
            process.kill(state.pid);
          } catch {
            // Already exited.
          }
        }
      },
    });
  } else {
    throw new Error(`Unknown phase ${phase}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch((error) => {
    const phase = process.argv[2];
    const enforce = process.env.DEPLOY_COORDINATOR_MODE === 'enforce';
    if (
      error instanceof AdmissionBlocked ||
      ((phase === 'begin' ||
        phase === 'check' ||
        phase === 'check-tasks-recovery' ||
        phase === 'attach') &&
        enforce)
    ) {
      if (phase === 'begin' && process.env.GITHUB_OUTPUT)
        appendFileSync(process.env.GITHUB_OUTPUT, 'publish=false\n');
      console.error(oneLine(error.message));
      process.exitCode = 1;
      return;
    }
    console.log(oneLine(`Deploy coordinator client error: ${error?.message}`));
    if (process.argv[2] === 'begin' && process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, 'publish=true\n');
  });
}
