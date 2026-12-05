import {
  pipelineLimits,
  pipelineStages,
  type Attempt,
  type PipelineRequest,
  type PipelineRun,
  type PipelineStage,
  type PipelineStore,
  type StageOperation,
  type StageResult,
} from './pipeline-types';
import type { AuditEvent } from './domain';
import type { Clock, Queue } from './ports';
import { sha256 } from './records';

export interface PipelineMessage {
  runId: string;
}

export const pipelineRunIdPattern = /^[a-f0-9]{64}$/;

export class PipelineInputError extends Error {}
export class PipelineRetry extends Error {}
class OperationDenied extends Error {}

export function validRunBudget(maxRuns: number): boolean {
  return (
    Number.isSafeInteger(maxRuns) &&
    maxRuns >= 0 &&
    maxRuns <= pipelineLimits.maxRunsPerEpoch
  );
}

export function pipelineStepKey(runId: string, stage: PipelineStage): string {
  return `${runId}:${stage}`;
}

async function runIdFor(
  request: PipelineRequest,
  epoch: number
): Promise<string> {
  return sha256(
    JSON.stringify([
      request.projectId,
      request.documentId,
      request.sourceRevision,
      request.boundary,
      request.extractModelId,
      request.extractHostId,
      request.embedModelId,
      request.embedHostId,
      request.promptVersion,
      epoch,
    ])
  );
}

export async function enqueuePipeline(
  store: PipelineStore,
  queue: Queue<PipelineMessage>,
  request: PipelineRequest
): Promise<PipelineRun | null> {
  const fence = await store.getFence(request.projectId);
  if (!fence?.enabled) return null;
  const run = await store.reserve(
    request,
    await runIdFor(request, fence.epoch),
    fence.epoch
  );
  if (run && (await store.permitDelivery(run.id, 'queue-send'))) {
    await queue.send({ runId: run.id });
    await store.confirmDelivery(run.id, 'queue-send');
  }
  return run;
}

export type WithPermit = <T>(
  operation: StageOperation,
  effect: () => Promise<T>
) => Promise<T>;
export type StageHandler = (
  run: PipelineRun,
  withPermit: WithPermit
) => Promise<StageResult>;

/** Durable audit sink, such as `Store.insert('audit', [event])`; repeated IDs are ignored. */
export type PipelineAudit = (event: AuditEvent) => Promise<void>;

export const pipelineAuditActor = 'system:research-pipeline';
export const fenceTrippedAction = 'pipeline.fence-tripped';

/**
 * Records one audit event when the stop fence has stopped `runId` at `stage`.
 * The event ID is derived from the run and stage, so a replay after a crash
 * or a Workflow retry records the same event once. Returns whether it tripped.
 */
export async function auditFenceTrip(
  store: PipelineStore,
  audit: PipelineAudit,
  clock: Clock,
  runId: string,
  stage: PipelineStage
): Promise<boolean> {
  const run = await store.getRun(runId);
  if (
    run?.stage !== stage ||
    run.status !== 'stopped' ||
    run.reason !== 'fence-closed'
  )
    return false;
  await audit({
    id: await sha256(JSON.stringify([runId, stage, fenceTrippedAction])),
    projectId: run.projectId,
    actorId: pipelineAuditActor,
    action: fenceTrippedAction,
    subjectId: runId,
    createdAt: clock.now(),
  });
  return true;
}

/** Terminalizes a stage whose delivery or lease gave up, auditing a fence stop. */
export async function abandonPipelineStage(
  store: PipelineStore,
  clock: Clock,
  runId: string,
  stage: PipelineStage,
  audit: PipelineAudit
): Promise<void> {
  await store.abandon(runId, stage, clock.now());
  await auditFenceTrip(store, audit, clock, runId, stage);
}

/**
 * Runs one stage attempt. Once the stop fence is closed the stage stops
 * unconditionally: no handler error, retry budget or awaiting claim schedules
 * another attempt, and the stop is audited.
 */
export async function executePipelineStage(
  store: PipelineStore,
  clock: Clock,
  runId: string,
  stage: PipelineStage,
  handler: StageHandler,
  audit: PipelineAudit
): Promise<void> {
  const attempt = await store.claim(runId, stage, clock.now());
  if (!attempt) {
    const run = await store.getRun(runId);
    if (
      run?.stage === stage &&
      (run.status === 'running' || run.status === 'ready')
    ) {
      if (await fenceOpen(store, run))
        throw new PipelineRetry('Stage is awaiting a durable claim');
      await store.abandon(runId, stage, clock.now());
    }
    await auditFenceTrip(store, audit, clock, runId, stage);
    return;
  }

  const result = await executeAttempt(store, clock, attempt, handler);
  await store.finish(attempt, result);
  if (await auditFenceTrip(store, audit, clock, runId, stage)) return;
  if (result.status === 'retry')
    throw new PipelineRetry('Pipeline stage retry');
}

async function fenceOpen(
  store: PipelineStore,
  run: Pick<PipelineRun, 'projectId' | 'epoch'>
): Promise<boolean> {
  const fence = await store.getFence(run.projectId);
  return Boolean(fence?.enabled && fence.epoch === run.epoch);
}

async function executeAttempt(
  store: PipelineStore,
  clock: Clock,
  attempt: Attempt,
  handler: StageHandler
): Promise<StageResult> {
  const withPermit: WithPermit = async (operation, effect) => {
    if (!(await store.permit(attempt, operation, clock.now())))
      throw new OperationDenied();
    return effect();
  };
  try {
    return await handler(attempt.run, withPermit);
  } catch (error) {
    // A closed fence wins over every failure, so nothing is retried past it.
    if (!(await fenceOpen(store, attempt.run)))
      return { status: 'stopped', reason: 'fence-closed' };
    if (error instanceof OperationDenied)
      return { status: 'failed', reason: 'operation-denied' };
    if (error instanceof PipelineInputError)
      return { status: 'failed', reason: 'invalid-input' };
    return attempt.run.attempt < pipelineLimits.attemptsPerStage
      ? { status: 'retry', reason: 'stage-error' }
      : { status: 'failed', reason: 'attempts-exhausted' };
  }
}

export function nextPipelineStage(
  stage: PipelineStage
): PipelineStage | undefined {
  return pipelineStages[pipelineStages.indexOf(stage) + 1];
}
