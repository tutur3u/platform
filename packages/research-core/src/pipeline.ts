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

export async function executePipelineStage(
  store: PipelineStore,
  clock: Clock,
  runId: string,
  stage: PipelineStage,
  handler: StageHandler
): Promise<void> {
  const attempt = await store.claim(runId, stage, clock.now());
  if (!attempt) {
    const run = await store.getRun(runId);
    if (
      run?.stage === stage &&
      (run.status === 'running' || run.status === 'ready')
    ) {
      const fence = await store.getFence(run.projectId);
      if (fence?.enabled && fence.epoch === run.epoch)
        throw new PipelineRetry('Stage is awaiting a durable claim');
      await store.abandon(runId, stage, clock.now());
    }
    return;
  }

  const result = await executeAttempt(store, clock, attempt, handler);
  await store.finish(attempt, result);
  if (result.status === 'retry')
    throw new PipelineRetry('Pipeline stage retry');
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
    if (error instanceof OperationDenied) {
      const fence = await store.getFence(attempt.run.projectId);
      return fence?.enabled && fence.epoch === attempt.run.epoch
        ? { status: 'failed', reason: 'operation-denied' }
        : { status: 'stopped', reason: 'fence-closed' };
    }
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
