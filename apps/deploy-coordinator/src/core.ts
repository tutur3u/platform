import { assertForwardCas, resolveClaimCas } from './cas-guard';
import {
  LIMITS,
  makeRoomForLane,
  markerKey,
  readOrCreateLane,
  verifyCheckGuards,
} from './deployment-retention';
import { type EnvironmentName, isSatelliteProduction } from './projects';
import { assertQualifiedCapacity, checkQualification } from './qualification';
import { defaultMeta, type EnvironmentStore } from './store';
import {
  type CasProof,
  type ClaimDecision,
  type CompleteInput,
  CoordinatorError,
  type CreateInput,
  type Deployment,
  type EnvironmentMeta,
  type EnvironmentSnapshot,
  type Grant,
  type Lane,
  type QualificationProof,
  type SatelliteWriteIntent,
  type SatelliteRecoveryProof,
} from './types';

export { LIMITS };

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

function fail(code: CoordinatorError['code'], message?: string): never {
  throw new CoordinatorError(code, message);
}

// The Durable Object serializes this synchronous state machine.
export class EnvironmentCore {
  constructor(
    private readonly store: EnvironmentStore,
    private readonly project: string,
    private readonly environment: EnvironmentName,
    private readonly newId: () => string
  ) {}
  #qualifiedQueue() {
    return this.project === 'upskii' && this.environment === 'production';
  }
  #holdsUncertainOutcome() {
    return (
      this.#qualifiedQueue() ||
      isSatelliteProduction(this.project, this.environment)
    );
  }
  // Operator stop, resume and reads are exempt from the daily call budget.
  charge(now: number, exempt = false) {
    if (exempt) return;
    const used = this.store.countRequest(
      utcDay(now),
      LIMITS.dailyBudget,
      false
    );
    if (used === null) fail('BUDGET_EXHAUSTED');
  }
  settle(now: number) {
    for (const deployment of this.store.publishing()) {
      const attempt = deployment.attempt;
      if (!attempt || now <= attempt.leaseDeadlineMs + LIMITS.graceMs) continue;
      if (this.#holdsUncertainOutcome())
        this.stop(
          'coordinator',
          'Publish lease lapsed; reconcile provider state',
          now
        );
      deployment.status = 'unknown';
      deployment.failureReason = 'LEASE_LAPSED';
      this.#finish(deployment, now);
    }
    for (const deployment of this.store.queuedBefore(now - LIMITS.queueTtlMs)) {
      deployment.status = 'cancelled';
      deployment.failureReason = 'QUEUE_EXPIRED';
      this.#finish(deployment, now);
    }
  }
  meta(): EnvironmentMeta {
    return this.store.readMeta();
  }
  get(id: string): Deployment {
    return this.store.readDeployment(id) ?? fail('NOT_FOUND');
  }
  create(input: CreateInput, now: number) {
    const existing = this.store.findByIdempotencyKey(input.idempotencyKey);
    if (existing) {
      if (existing.bodyDigest !== input.bodyDigest)
        fail('CONFLICT', 'Idempotency key reused with a different body');
      return { deployment: existing, created: false };
    }
    if (this.#qualifiedQueue() && input.kind === 'deploy')
      assertQualifiedCapacity(input, this.store);
    if (
      this.environment === 'production' &&
      input.kind === 'deploy' &&
      input.ref.startsWith('refs/tags/release/') &&
      ['admin', 'contacts', 'track', 'learn', 'teach', 'inventory'].includes(
        this.project
      ) &&
      (!input.cas?.observedCurrentSha ||
        input.cas.observedCurrentSha === input.sha)
    ) {
      fail('STALE_GRANT', 'A release tag requires a distinct live source');
    }
    assertForwardCas(this.store, input);
    const lane = this.#lane(input.lane, now);
    const laneIsOpen =
      lane.lockDeploymentId !== null ||
      this.store.queued(input.lane).length > 0;
    if (
      !laneIsOpen &&
      this.environment === 'preview' &&
      this.store.openLaneCount() >= LIMITS.openPreviewLanes
    )
      fail('CAPACITY', 'Too many open preview lanes');
    if (!this.store.readLane(input.lane))
      makeRoomForLane(
        this.store,
        LIMITS.maxLanes,
        isSatelliteProduction(this.project, this.environment)
          ? 0
          : now - LIMITS.reconcileMs
      );

    const deployment: Deployment = {
      id: this.newId(),
      project: this.project,
      environment: this.environment,
      lane: input.lane,
      seq: this.store.nextSeq(),
      kind: input.kind,
      status: 'queued',
      sha: input.sha,
      ref: input.ref,
      plan: input.plan,
      sourceDeploymentId: input.sourceDeploymentId,
      artifact: input.artifact,
      url: null,
      logsUrl: input.logsUrl,
      actor: input.actor,
      runId: input.runId,
      supersededBy: null,
      attempt: null,
      reconciled: false,
      ...(input.cas && { cas: input.cas }),
      failureReason: null,
      closedBy: null,
      idempotencyKey: input.idempotencyKey,
      bodyDigest: input.bodyDigest,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    if (input.kind === 'deploy' && !this.#qualifiedQueue()) {
      const newest = this.store.maxDeployRunId(input.lane);
      if (input.runId !== null && newest !== null && input.runId < newest) {
        deployment.status = 'superseded';
        deployment.failureReason = 'NEWER_RUN_EXISTS';
        this.#finish(deployment, now);
        return { deployment, created: true };
      }
      this.#supersedeQueuedDeploys(input.lane, deployment, now);
    } else if (input.kind === 'rollback') {
      this.#supersedeQueuedDeploys(input.lane, deployment, now);
      lane.held = true;
      lane.holdReason = `rollback:${deployment.id}`;
    }
    lane.updatedAt = now;
    this.store.writeLane(lane);
    this.store.writeDeployment(deployment);
    return { deployment, created: true };
  }
  claim(
    id: string,
    workerId: string,
    runId: number | null,
    now: number,
    proof?: QualificationProof,
    cas?: CasProof
  ) {
    const deployment = this.#owned(id, runId);
    const lane = this.#lane(deployment.lane, now);
    const meta = this.store.readMeta();
    const wait = LIMITS.retryAfterSeconds;
    if (deployment.status === 'superseded')
      return {
        decision: 'superseded',
        supersededBy: deployment.supersededBy,
      } satisfies ClaimDecision;
    if (deployment.status === 'publishing') {
      if (deployment.attempt?.workerId === workerId)
        return this.#granted(deployment);
      return {
        decision: 'wait',
        retryAfterSeconds: wait,
        blockedBy: deployment.id,
      } satisfies ClaimDecision;
    }
    if (deployment.status !== 'queued')
      return {
        decision: 'terminal',
        status: deployment.status,
      } satisfies ClaimDecision;
    if (meta.stopped)
      return {
        decision: 'stopped',
        retryAfterSeconds: wait,
        stopRevision: meta.stopRevision,
      } satisfies ClaimDecision;
    if (lane.held && deployment.kind === 'deploy')
      return {
        decision: 'held',
        retryAfterSeconds: wait,
        reason: lane.holdReason,
      } satisfies ClaimDecision;
    if (lane.lockDeploymentId && lane.lockDeploymentId !== deployment.id)
      return {
        decision: 'wait',
        retryAfterSeconds: wait,
        blockedBy: lane.lockDeploymentId,
      } satisfies ClaimDecision;
    const queue = this.store.queued(deployment.lane);
    let coveredDeploymentIds: string[] | undefined;
    let first: Deployment | undefined;
    if (this.#qualifiedQueue() && deployment.kind === 'deploy') {
      if (!proof || !deployment.artifact?.digest)
        fail(
          'INVALID_STATE',
          'Qualified deploy requires ancestry and sealed artifact'
        );
      const current = this.store.current(lane.lane);
      const qualification = checkQualification(
        deployment,
        queue,
        current,
        proof
      );
      if (qualification.coveredByLive) {
        deployment.status = 'superseded';
        deployment.supersededBy = current?.id ?? null;
        deployment.failureReason = 'ALREADY_COVERED_BY_LIVE';
        this.#finish(deployment, now);
        return {
          decision: 'superseded',
          supersededBy: deployment.supersededBy,
        } satisfies ClaimDecision;
      }
      first = qualification.blockedBy;
      coveredDeploymentIds = qualification.coveredDeploymentIds;
    } else {
      first = queue.find(
        (queued) =>
          !(lane.held && queued.kind === 'deploy') &&
          (deployment.kind !== 'deploy' || queued.kind === 'deploy')
      );
    }
    if (first && first.id !== deployment.id)
      return {
        decision: 'wait',
        retryAfterSeconds: wait,
        blockedBy: first.id,
      } satisfies ClaimDecision;
    assertForwardCas(this.store, {
      lane: deployment.lane,
      kind: deployment.kind,
      sha: deployment.sha,
      cas: resolveClaimCas(deployment.cas, cas),
    });

    lane.epoch += 1;
    lane.lockDeploymentId = deployment.id;
    lane.updatedAt = now;
    const leaseDeadlineMs = now + LIMITS.leaseMs;
    deployment.status = 'publishing';
    deployment.attempt = {
      jobId: deployment.id,
      attemptId: this.newId(),
      workerId,
      epoch: lane.epoch,
      targetLockId: `${this.project}:${this.environment}:${deployment.lane}`,
      stopRevision: meta.stopRevision,
      leaseDeadline: new Date(leaseDeadlineMs).toISOString(),
      startedAt: now,
      leaseDeadlineMs,
      ...(coveredDeploymentIds && { coveredDeploymentIds }),
    };
    deployment.updatedAt = now;
    this.store.writeLane(lane);
    this.store.writeDeployment(deployment);
    return this.#granted(deployment);
  }
  #activeLease(id: string, grant: GrantRef, runId: number | null, now: number) {
    const deployment = this.#owned(id, runId);
    if (deployment.status === 'unknown') fail('LEASE_EXPIRED');
    if (deployment.status !== 'publishing') fail('INVALID_STATE');
    const attempt = this.#matching(deployment, grant);
    if (
      now >= attempt.leaseDeadlineMs ||
      now - attempt.startedAt >= LIMITS.maxAttemptMs
    )
      fail('LEASE_EXPIRED');
    return { deployment, attempt };
  }
  check(
    id: string,
    grant: GrantRef,
    runId: number | null,
    now: number,
    options?: { intent?: SatelliteWriteIntent; requireLatest?: boolean }
  ) {
    const { deployment } = this.#activeLease(id, grant, runId, now);
    if (this.store.readMeta().stopped) fail('STOPPED');
    // Recheck the stored observation inside the lease before a forward write.
    // A recovery operation must still be able to restore the prior version.
    if (options?.requireLatest) assertForwardCas(this.store, deployment);
    const pendingWriteId = verifyCheckGuards(this.store, deployment, {
      qualifiedQueue: this.#qualifiedQueue(),
      satelliteProduction: isSatelliteProduction(
        this.project,
        this.environment
      ),
      intent: options?.intent,
      requireLatest: options?.requireLatest,
    });
    const grantOut = this.#granted(deployment).grant;
    return pendingWriteId ? { ...grantOut, pendingWriteId } : grantOut;
  }
  heartbeat(id: string, grant: GrantRef, runId: number | null, now: number) {
    const { deployment, attempt } = this.#activeLease(id, grant, runId, now);
    attempt.leaseDeadlineMs = Math.min(
      now + LIMITS.leaseMs,
      attempt.startedAt + LIMITS.maxAttemptMs
    );
    attempt.leaseDeadline = new Date(attempt.leaseDeadlineMs).toISOString();
    deployment.updatedAt = now;
    this.store.writeDeployment(deployment);
    return this.#granted(deployment).grant;
  }
  complete(
    id: string,
    input: CompleteInput,
    runId: number | null,
    now: number
  ) {
    const deployment = this.#owned(id, runId);
    if (
      deployment.status === 'unknown' &&
      isSatelliteProduction(this.project, this.environment)
    ) {
      this.#matching(deployment, input.grant);
      return deployment;
    }
    if (
      this.#holdsUncertainOutcome() &&
      (deployment.status === 'publishing' || deployment.status === 'unknown') &&
      input.outcome === 'failed' &&
      !input.failureSafe
    ) {
      this.#matching(deployment, input.grant);
      if (deployment.status === 'unknown') return deployment;
      this.stop(
        'coordinator',
        'Publish outcome needs provider reconciliation',
        now
      );
      deployment.status = 'unknown';
      deployment.failureReason = 'PUBLISH_OUTCOME_UNKNOWN';
      this.#finish(deployment, now);
      return deployment;
    }
    if (deployment.status === 'publishing') {
      this.#matching(deployment, input.grant);
      this.#applyOutcome(deployment, input);
      this.#finish(deployment, now);
      if (
        input.outcome === 'succeeded' &&
        deployment.attempt?.coveredDeploymentIds
      )
        this.#supersedeQueuedDeploys(deployment.lane, deployment, now);
      return deployment;
    }
    if (deployment.status === 'succeeded' || deployment.status === 'failed') {
      this.#matching(deployment, input.grant);
      if (deployment.status !== input.outcome)
        fail('CONFLICT', 'A different outcome is already recorded');
      return deployment;
    }
    if (deployment.status === 'unknown') {
      this.#matching(deployment, input.grant);
      this.#applyOutcome(deployment, input);
      deployment.reconciled = true;
      deployment.updatedAt = now;
      this.store.writeDeployment(deployment);
      if (
        input.outcome === 'succeeded' &&
        deployment.attempt?.coveredDeploymentIds &&
        this.store.current(deployment.lane)?.id === deployment.id
      )
        this.#supersedeQueuedDeploys(deployment.lane, deployment, now);
      return deployment;
    }
    fail('STALE_GRANT');
  }

  // CI gives up its own queued deployment (held, or nothing to publish).
  skip(id: string, runId: number | null, reason: string, now: number) {
    const deployment = this.#owned(id, runId);
    if (deployment.status === 'cancelled' || deployment.status === 'superseded')
      return deployment;
    if (deployment.status !== 'queued') fail('INVALID_STATE');
    deployment.status = 'cancelled';
    deployment.failureReason = reason;
    this.#finish(deployment, now);
    return deployment;
  }
  cancel(id: string, actor: string, now: number) {
    const deployment = this.get(id);
    if (deployment.status === 'cancelled') return deployment;
    if (deployment.status !== 'queued') fail('INVALID_STATE');
    deployment.status = 'cancelled';
    deployment.failureReason = 'CANCELLED_BY_OPERATOR';
    deployment.closedBy = actor;
    this.#finish(deployment, now);
    return deployment;
  }

  // Records the outcome of a promotion or rollback marker that an operator
  // carried out with the owning release tooling.
  resolve(
    id: string,
    outcome: 'succeeded' | 'failed',
    actor: string,
    url: string | null,
    now: number,
    proof?: SatelliteRecoveryProof
  ) {
    const deployment = this.get(id);
    const recovery =
      deployment.status === 'unknown' &&
      isSatelliteProduction(this.project, this.environment) &&
      Boolean(proof);
    if (!recovery && deployment.kind === 'deploy')
      fail(
        'INVALID_STATE',
        'Not a marker or an unknown satellite with evidence'
      );
    if (deployment.status === outcome && deployment.closedBy === actor)
      return deployment;
    if (!recovery && deployment.status !== 'queued') fail('INVALID_STATE');
    if (recovery) {
      deployment.reconciled = true;
      deployment.satelliteRecovery = proof;
    }
    const lane = this.#lane(deployment.lane, now);
    if (lane.lockDeploymentId) fail('INVALID_STATE', 'Lane is publishing');
    lane.epoch += 1;
    lane.updatedAt = now;
    this.store.writeLane(lane);
    deployment.attempt = {
      jobId: deployment.id,
      attemptId: this.newId(),
      workerId: 'operator',
      epoch: lane.epoch,
      targetLockId: `${this.project}:${this.environment}:${deployment.lane}`,
      stopRevision: this.store.readMeta().stopRevision,
      leaseDeadline: new Date(now).toISOString(),
      startedAt: now,
      leaseDeadlineMs: now,
    };
    deployment.closedBy = actor;
    this.#applyOutcome(deployment, {
      grant: deployment.attempt,
      outcome,
      url,
      artifact: null,
      failureReason: outcome === 'failed' ? 'RESOLVED_FAILED' : null,
    });
    this.#finish(deployment, now);
    return deployment;
  }
  rollback(targetId: string, actor: string, now: number) {
    if (this.environment === 'preview')
      fail('INVALID_STATE', 'Preview cannot roll back');
    const target = this.get(targetId);
    if (target.status !== 'succeeded') fail('INVALID_STATE');
    const current = this.store.current(target.lane);
    // A succeeded rollback serves its source, so compare what each serves.
    const serves = (d: Deployment) =>
      d.kind === 'rollback' ? (d.sourceDeploymentId ?? d.id) : d.id;
    if (current && serves(current) === serves(target))
      fail('INVALID_STATE', 'Already current');
    // Keyed by what the target serves, so rollbacks to a deployment and to a
    // rollback of it share one marker.
    const key = markerKey(
      this.store,
      `rollback:${serves(target)}:${current?.id ?? 'none'}`
    );
    return this.create(
      {
        project: this.project,
        environment: this.environment,
        lane: target.lane,
        kind: 'rollback',
        sha: target.sha,
        ref: target.ref,
        plan: null,
        // Always the deployment actually served, so a rollback to a rollback
        // still names the original and `serves` stays one level deep.
        sourceDeploymentId: serves(target),
        artifact: target.artifact,
        logsUrl: null,
        actor,
        runId: null,
        idempotencyKey: key,
        bodyDigest: key,
      },
      now
    );
  }

  // Queues a production promotion of a succeeded staging deployment.
  promotion(source: Deployment, actor: string, now: number) {
    if (this.environment !== 'production' || source.environment !== 'staging')
      fail('INVALID_STATE', 'Only staging promotes to production');
    if (source.status !== 'succeeded') fail('INVALID_STATE');
    const key = markerKey(this.store, `promote:${source.project}:${source.id}`);
    return this.create(
      {
        project: this.project,
        environment: this.environment,
        lane: 'default',
        kind: 'promotion',
        sha: source.sha,
        ref: source.ref,
        plan: source.plan,
        sourceDeploymentId: source.id,
        artifact: null,
        logsUrl: null,
        actor,
        runId: null,
        idempotencyKey: key,
        bodyDigest: key,
      },
      now
    );
  }
  releaseHold(laneName: string, now: number) {
    const lane = this.#lane(laneName, now);
    lane.held = false;
    lane.holdReason = null;
    lane.updatedAt = now;
    this.store.writeLane(lane);
    return lane;
  }
  stop(actor: string, reason: string, now: number) {
    const meta = this.store.readMeta();
    if (meta.stopped) return meta;
    const next: EnvironmentMeta = {
      stopped: true,
      stopRevision: meta.stopRevision + 1,
      stopReason: reason,
      stoppedBy: actor,
      updatedAt: now,
    };
    this.store.writeMeta(next);
    return next;
  }
  resume(now: number) {
    const meta = this.store.readMeta();
    if (!meta.stopped) return meta;
    if (
      isSatelliteProduction(this.project, this.environment) &&
      this.store
        .listLanes()
        .some(({ lane }) => this.store.hasUnknownSince(lane, 0))
    )
      fail('INVALID_STATE', 'Resolve the unknown deployment before resuming');
    const next = { ...meta, stopped: false, stopReason: null, updatedAt: now };
    this.store.writeMeta(next);
    return next;
  }
  snapshot(): EnvironmentSnapshot {
    return {
      meta: this.store.readMeta(),
      lanes: this.store.listLanes().map((lane) => ({
        ...lane,
        current: this.store.current(lane.lane),
        deployments: this.store.recent(lane.lane, LIMITS.snapshotPerLane),
      })),
    };
  }
  #granted(deployment: Deployment) {
    const {
      startedAt: _started,
      leaseDeadlineMs: _ms,
      coveredDeploymentIds: _covered,
      ...grant
    } = deployment.attempt ?? fail('INVALID_STATE');
    return {
      decision: 'granted',
      grant: grant satisfies Grant,
      deployment,
    } satisfies ClaimDecision;
  }

  // CI calls are bound to the run that created the deployment, not to its
  // attempt: a re-run attempt registers its own deployment (the idempotency
  // key carries run_attempt) yet may still skip or close one its earlier
  // attempt left open. Publishing rights stay fenced by the grant's attemptId
  // and epoch, which a different attempt never holds.
  #owned(id: string, runId: number | null) {
    const deployment = this.get(id);
    if (runId !== null && deployment.runId !== runId) fail('RUN_MISMATCH');
    return deployment;
  }

  #matching(deployment: Deployment, grant: GrantRef) {
    const attempt = deployment.attempt;
    if (
      !attempt ||
      attempt.attemptId !== grant.attemptId ||
      attempt.epoch !== grant.epoch
    )
      fail('STALE_GRANT');
    return attempt;
  }
  #applyOutcome(deployment: Deployment, input: CompleteInput) {
    deployment.status = input.outcome;
    deployment.url = input.url ?? deployment.url;
    deployment.artifact = input.artifact ?? deployment.artifact;
    deployment.failureReason =
      input.outcome === 'failed' ? (input.failureReason ?? 'FAILED') : null;
  }

  // Records a terminal transition, frees the lane and applies retention.
  #finish(deployment: Deployment, now: number) {
    deployment.updatedAt = now;
    deployment.finishedAt ??= now;
    const lane = this.#lane(deployment.lane, now);
    if (lane.lockDeploymentId === deployment.id) lane.lockDeploymentId = null;
    // A successful promotion resumes automatic deploys. An operator cancelling
    // the rollback that placed the hold abandons it, so the hold passes to
    // another queued rollback in the lane or is released; a failed or expired
    // rollback keeps the hold until an operator releases it.
    if (deployment.kind === 'promotion' && deployment.status === 'succeeded') {
      lane.held = false;
      lane.holdReason = null;
    } else if (
      deployment.kind === 'rollback' &&
      deployment.status === 'cancelled' &&
      deployment.closedBy !== null &&
      lane.holdReason === `rollback:${deployment.id}`
    ) {
      const pending = this.store
        .queued(deployment.lane)
        .find(
          (queued) => queued.kind === 'rollback' && queued.id !== deployment.id
        );
      lane.held = pending !== undefined;
      lane.holdReason = pending ? `rollback:${pending.id}` : null;
    }
    lane.updatedAt = now;
    this.store.writeLane(lane);
    this.store.writeDeployment(deployment);
    this.store.pruneTerminal(
      deployment.lane,
      LIMITS.retainPerLane,
      this.store.current(deployment.lane)?.id ?? null,
      isSatelliteProduction(this.project, this.environment)
        ? 0
        : now - LIMITS.reconcileMs
    );
  }
  #supersedeQueuedDeploys(lane: string, by: Deployment, now: number) {
    for (const queued of this.store.queued(lane)) {
      if (queued.kind !== 'deploy') continue;
      if (
        by.attempt?.coveredDeploymentIds
          ? !by.attempt.coveredDeploymentIds.includes(queued.id)
          : by.kind === 'deploy' &&
            by.runId !== null &&
            queued.runId !== null &&
            queued.runId > by.runId
      )
        continue;
      queued.status = 'superseded';
      queued.supersededBy = by.id;
      this.#finish(queued, now);
    }
  }
  #lane(name: string, now: number): Lane {
    return readOrCreateLane(this.store, name, now);
  }
}

export type GrantRef = Pick<Grant, 'attemptId' | 'epoch'>;

export { defaultMeta };
