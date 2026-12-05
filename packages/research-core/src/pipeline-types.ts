import type { DataBoundary } from './domain';

export const pipelineStages = ['read', 'extract', 'link', 'score'] as const;
export type PipelineStage = (typeof pipelineStages)[number];

export const stageOperations = {
  read: ['document-read', 'source-read', 'artifact-write'],
  extract: ['artifact-read', 'model-extract', 'artifact-write'],
  link: ['artifact-read', 'artifact-write'],
  score: ['artifact-read', 'model-embed', 'vector-upsert', 'result-write'],
} as const satisfies Record<PipelineStage, readonly string[]>;

export type StageOperation = (typeof stageOperations)[PipelineStage][number];
export type DeliveryOperation = 'queue-send' | 'workflow-start';
export const pipelineLimits = {
  attemptsPerStage: 2,
  attemptsPerDelivery: 2,
  leaseMs: 60_000,
  maxRunsPerEpoch: 100,
} as const;

export interface PipelineFence {
  epoch: number;
  enabled: boolean;
  remainingRuns: number;
}

export interface PipelineRequest {
  projectId: string;
  documentId: string;
  sourceRevision: string;
  boundary: DataBoundary;
  extractModelId: string;
  extractHostId: string;
  embedModelId: string;
  embedHostId: string;
  promptVersion: string;
}

export interface PipelineRun extends PipelineRequest {
  id: string;
  epoch: number;
  stage: PipelineStage;
  attempt: number;
  leasedUntil: number;
  status: 'ready' | 'running' | 'completed' | 'skipped' | 'stopped' | 'failed';
  artifact?: string;
  reason?: string;
}

export interface Attempt {
  run: PipelineRun;
}

export type StageResult =
  | { status: 'advance'; artifact: string }
  | { status: 'completed' }
  | { status: 'skipped' | 'stopped' | 'retry' | 'failed'; reason: string };

/** Implement the admissions and transitions atomically against one durable control store. */
export interface PipelineStore {
  getFence(projectId: string): Promise<PipelineFence | null>;
  /** Compare expectedEpoch. Every successful enable or stop increments the epoch. */
  setFence(
    projectId: string,
    expectedEpoch: number,
    maxRuns: number
  ): Promise<PipelineFence | null>;
  reserve(
    request: PipelineRequest,
    runId: string,
    epoch: number
  ): Promise<PipelineRun | null>;
  getRun(runId: string): Promise<PipelineRun | null>;
  claim(
    runId: string,
    stage: PipelineStage,
    now: number
  ): Promise<Attempt | null>;
  permit(
    attempt: Attempt,
    operation: StageOperation,
    now: number
  ): Promise<boolean>;
  permitDelivery(runId: string, operation: DeliveryOperation): Promise<boolean>;
  confirmDelivery(runId: string, operation: DeliveryOperation): Promise<void>;
  finish(attempt: Attempt, result: StageResult): Promise<void>;
  /** Terminalizes only if the requested stage still matches and no attempt is live. */
  abandon(runId: string, stage: PipelineStage, now: number): Promise<void>;
}
