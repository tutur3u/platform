import type { MemoryStore } from './memory-store';
import { nextPipelineStage, validRunBudget } from './pipeline';
import { policyAllowsModelHost } from './records';
import { pipelineLimits, stageOperations } from './pipeline-types';
import type {
  Attempt,
  DeliveryOperation,
  PipelineFence,
  PipelineRequest,
  PipelineRun,
  PipelineStage,
  PipelineStore,
  StageOperation,
  StageResult,
} from './pipeline-types';

interface RunState {
  run: PipelineRun;
  permits: Set<string>;
  deliveries: Record<DeliveryOperation, { count: number; confirmed: boolean }>;
}

export class MemoryPipelineStore implements PipelineStore {
  private readonly fences = new Map<
    string,
    PipelineFence & { revision: number }
  >();
  private readonly runs = new Map<string, RunState>();

  constructor(private readonly data: MemoryStore) {}

  private currentFence(projectId: string): PipelineFence | null {
    if (!this.data.project(projectId)) return null;
    const fence = this.fences.get(projectId);
    if (!fence) return { epoch: 0, enabled: false, remainingRuns: 0 };
    if (fence.revision !== this.data.controlRevision(projectId)) {
      return { epoch: fence.epoch, enabled: false, remainingRuns: 0 };
    }
    return {
      epoch: fence.epoch,
      enabled: fence.enabled,
      remainingRuns: fence.remainingRuns,
    };
  }

  async getFence(projectId: string): Promise<PipelineFence | null> {
    return this.currentFence(projectId);
  }

  async setFence(
    projectId: string,
    expectedEpoch: number,
    maxRuns: number
  ): Promise<PipelineFence | null> {
    if (!validRunBudget(maxRuns)) throw new RangeError('Invalid run budget');
    const fence = this.currentFence(projectId);
    if (
      !fence ||
      fence.epoch !== expectedEpoch ||
      (maxRuns > 0 &&
        (!this.data.project(projectId)?.enabled ||
          !this.data.policy(projectId)))
    )
      return null;
    const opened = {
      epoch: expectedEpoch + 1,
      enabled: maxRuns > 0,
      remainingRuns: maxRuns,
    };
    this.fences.set(projectId, {
      ...opened,
      revision: this.data.controlRevision(projectId),
    });
    return opened;
  }

  private active(run: Pick<PipelineRun, 'projectId' | 'epoch'>): boolean {
    const fence = this.currentFence(run.projectId);
    return Boolean(fence?.enabled && fence.epoch === run.epoch);
  }

  async reserve(
    request: PipelineRequest,
    runId: string,
    epoch: number
  ): Promise<PipelineRun | null> {
    if (!this.active({ projectId: request.projectId, epoch })) return null;
    const existing = this.runs.get(runId);
    if (existing) return structuredClone(existing.run);
    const policy = this.data.policy(request.projectId);
    const fence = this.fences.get(request.projectId);
    if (
      !fence ||
      fence.remainingRuns === 0 ||
      policy?.dataBoundary !== request.boundary ||
      !policyAllowsModelHost(
        policy,
        request.extractModelId,
        request.extractHostId
      ) ||
      !policyAllowsModelHost(policy, request.embedModelId, request.embedHostId)
    )
      return null;
    fence.remainingRuns--;
    const run: PipelineRun = {
      ...request,
      id: runId,
      epoch,
      stage: 'read',
      attempt: 0,
      leasedUntil: 0,
      status: 'ready',
    };
    this.runs.set(runId, {
      run,
      permits: new Set(),
      deliveries: {
        'queue-send': { count: 0, confirmed: false },
        'workflow-start': { count: 0, confirmed: false },
      },
    });
    return structuredClone(run);
  }

  async getRun(runId: string): Promise<PipelineRun | null> {
    const state = this.runs.get(runId);
    if (!state) return null;
    const run = structuredClone(state.run);
    if (
      (run.status === 'ready' || run.status === 'running') &&
      !this.active(run)
    ) {
      run.status = 'stopped';
      run.reason = 'fence-closed';
    }
    return run;
  }

  async claim(
    runId: string,
    stage: PipelineStage,
    now: number
  ): Promise<Attempt | null> {
    const run = this.runs.get(runId)?.run;
    if (
      !run ||
      !this.active(run) ||
      run.stage !== stage ||
      (run.status !== 'ready' && run.status !== 'running') ||
      run.leasedUntil > now ||
      run.attempt >= pipelineLimits.attemptsPerStage
    )
      return null;
    run.attempt++;
    run.status = 'running';
    run.leasedUntil = now + pipelineLimits.leaseMs;
    return { run: structuredClone(run) };
  }

  async permit(
    attempt: Attempt,
    operation: StageOperation,
    now: number
  ): Promise<boolean> {
    const state = this.runs.get(attempt.run.id);
    const run = state?.run;
    if (
      !state ||
      !run ||
      !this.active(run) ||
      run.stage !== attempt.run.stage ||
      run.attempt !== attempt.run.attempt ||
      run.status !== 'running' ||
      run.leasedUntil <= now ||
      !(stageOperations[run.stage] as readonly StageOperation[]).includes(
        operation
      )
    )
      return false;
    const key = JSON.stringify([run.stage, run.attempt, operation]);
    if (state.permits.has(key)) return false;
    state.permits.add(key);
    return true;
  }

  async permitDelivery(
    runId: string,
    operation: DeliveryOperation
  ): Promise<boolean> {
    const state = this.runs.get(runId);
    if (
      !state ||
      !this.active(state.run) ||
      state.run.stage !== 'read' ||
      state.run.status !== 'ready' ||
      state.run.attempt !== 0
    )
      return false;
    if (
      operation === 'workflow-start' &&
      state.deliveries['queue-send'].count === 0
    )
      return false;
    const delivery = state.deliveries[operation];
    if (
      delivery.confirmed ||
      delivery.count >= pipelineLimits.attemptsPerDelivery
    )
      return false;
    delivery.count++;
    return true;
  }

  async confirmDelivery(
    runId: string,
    operation: DeliveryOperation
  ): Promise<void> {
    const delivery = this.runs.get(runId)?.deliveries[operation];
    if (delivery?.count) delivery.confirmed = true;
  }

  async finish(attempt: Attempt, result: StageResult): Promise<void> {
    const run = this.runs.get(attempt.run.id)?.run;
    if (
      run?.status !== 'running' ||
      run.stage !== attempt.run.stage ||
      run.attempt !== attempt.run.attempt
    )
      return;
    run.leasedUntil = 0;
    if (!this.active(run)) {
      run.status = 'stopped';
      run.reason = 'fence-closed';
      return;
    }
    if (result.status === 'advance') {
      const next = nextPipelineStage(run.stage);
      if (!next) throw new TypeError('Terminal stage cannot advance');
      run.stage = next;
      run.attempt = 0;
      run.status = 'ready';
      run.artifact = result.artifact;
      delete run.reason;
    } else {
      run.status = result.status === 'retry' ? 'ready' : result.status;
      run.reason = 'reason' in result ? result.reason : undefined;
    }
  }

  async abandon(
    runId: string,
    stage: PipelineStage,
    now: number
  ): Promise<void> {
    const run = this.runs.get(runId)?.run;
    if (
      !run ||
      run.stage !== stage ||
      (run.status !== 'ready' && run.status !== 'running') ||
      run.leasedUntil > now
    )
      return;
    const active = this.active(run);
    run.status = active ? 'failed' : 'stopped';
    run.reason = active ? 'attempts-exhausted' : 'fence-closed';
    run.leasedUntil = 0;
  }
}
