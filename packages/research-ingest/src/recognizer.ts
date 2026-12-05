import {
  PipelineInputError,
  policyAllowsModelHost,
  type ModelCall,
  type PipelineStore,
  type ProjectPolicy,
} from '@tuturuuu/research-core';
import type {
  RecognitionInput,
  RecognitionPurpose,
  RecognitionRouter,
  RecognizedLine,
  TranscriptSegment,
} from './recognition';
import type { IngestLimits } from './types';

export interface PinnedModel {
  modelId: string;
  hostId: string;
}

export type RecognitionStopReason =
  | 'fence-closed'
  | 'run-budget'
  | 'document-budget'
  | 'not-configured'
  | 'not-permitted';

export class RecognitionStopped extends Error {
  constructor(readonly reason: RecognitionStopReason) {
    super(`Recognition unavailable: ${reason}`);
    this.name = 'RecognitionStopped';
  }
}

export interface RecognizerOptions {
  router: RecognitionRouter;
  policy: ProjectPolicy;
  models: Partial<Record<RecognitionPurpose, PinnedModel>>;
  /** Lane-2 execution control. Model calls run only while this project's fence stays open at the same epoch. */
  pipeline: PipelineStore;
  limits: Pick<
    IngestLimits,
    'maxModelCallsPerRun' | 'maxModelPagesPerDocument' | 'modelAttempts'
  >;
}

export interface DocumentBudget {
  modelPages: number;
}

/**
 * Bounds every model-backed ingest step: allowlisted model and pinned host,
 * a per-run call budget, a per-document page budget, a retry cap, and the
 * project's durable stop fence checked before every provider call.
 */
export class BoundedRecognizer {
  callsUsed = 0;
  stopped?: RecognitionStopReason;

  private constructor(
    private readonly options: RecognizerOptions,
    readonly epoch: number
  ) {}

  /** Opens a recognizer against the current fence epoch, or returns null when the fence is closed. */
  static async open(
    options: RecognizerOptions
  ): Promise<BoundedRecognizer | null> {
    const fence = await options.pipeline.getFence(options.policy.projectId);
    if (!fence?.enabled) return null;
    return new BoundedRecognizer(options, fence.epoch);
  }

  configured(purpose: RecognitionPurpose): boolean {
    return Boolean(this.options.models[purpose]);
  }

  private async admit(
    purpose: RecognitionPurpose,
    document?: DocumentBudget
  ): Promise<ModelCall> {
    if (this.stopped === 'fence-closed' || this.stopped === 'run-budget')
      throw new RecognitionStopped(this.stopped);
    const pinned = this.options.models[purpose];
    if (!pinned) throw new RecognitionStopped('not-configured');
    const { policy, limits, pipeline } = this.options;
    if (!policyAllowsModelHost(policy, pinned.modelId, pinned.hostId))
      throw new RecognitionStopped('not-permitted');
    if (document && document.modelPages >= limits.maxModelPagesPerDocument)
      throw new RecognitionStopped('document-budget');
    if (this.callsUsed >= limits.maxModelCallsPerRun) {
      this.stopped = 'run-budget';
      throw new RecognitionStopped('run-budget');
    }
    const fence = await pipeline.getFence(policy.projectId);
    if (!fence?.enabled || fence.epoch !== this.epoch) {
      this.stopped = 'fence-closed';
      throw new RecognitionStopped('fence-closed');
    }
    this.callsUsed++;
    return {
      policy,
      modelId: pinned.modelId,
      hostId: pinned.hostId,
      boundary: policy.dataBoundary,
    };
  }

  private async attempt<T>(
    purpose: RecognitionPurpose,
    document: DocumentBudget | undefined,
    effect: (call: ModelCall) => Promise<T>
  ): Promise<T> {
    let lastError: unknown;
    for (
      let attempt = 1;
      attempt <= this.options.limits.modelAttempts;
      attempt++
    ) {
      const call = await this.admit(purpose, document);
      try {
        return await effect(call);
      } catch (error) {
        if (
          error instanceof PipelineInputError ||
          error instanceof RecognitionStopped
        )
          throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('Recognition failed');
  }

  async ocr(
    image: RecognitionInput,
    document: DocumentBudget
  ): Promise<RecognizedLine[]> {
    try {
      return await this.attempt('ocr', document, (call) =>
        this.options.router.ocr(call, image)
      );
    } finally {
      document.modelPages++;
    }
  }

  async transcribe(audio: RecognitionInput): Promise<TranscriptSegment[]> {
    return this.attempt('transcribe', undefined, (call) =>
      this.options.router.transcribe(call, audio)
    );
  }
}
