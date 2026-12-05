import type { WorkflowStep } from 'cloudflare:workers';
import {
  CloudflareQueue,
  D1PipelineStore,
  D1ResearchStore,
  R2BlobStore,
  VectorizeIndex,
  allowsCloudflareModel,
  extractionPromptVersion,
  createAiGatewayRouter,
  gatewayModelHost,
  researchModels,
  type ResearchGatewayEnv,
} from '@tuturuuu/research-cloudflare';
import {
  abandonPipelineStage,
  documentSourceRevision,
  enqueuePipeline,
  executePipelineStage,
  nextPipelineStage,
  pipelineStages,
  pipelineStepKey,
  type ModelRouter,
  type PipelineAudit,
  type PipelineMessage,
  type VectorIndex,
} from '@tuturuuu/research-core';
import { consumeQueue, runIdFrom } from './delivery';
import { createStageHandlers } from './stages';

export interface Env extends ResearchGatewayEnv {
  RESEARCH_APP: string;
  RESEARCH_CONTROL: D1Database;
  RESEARCH_PROJECT_1: D1Database;
  RESEARCH_PROJECT_2?: D1Database;
  RESEARCH_BLOBS: R2Bucket;
  RESEARCH_QUEUE: Queue<PipelineMessage>;
  RESEARCH_WORKFLOW: Workflow<PipelineMessage>;
  RESEARCH_VECTORS: Vectorize;
}

type RuntimeEnvironment = Omit<Env, 'RESEARCH_VECTORS'>;

const clock = { now: () => Date.now() };
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(id);

export function buildRuntime(
  env: RuntimeEnvironment,
  providers: { models: ModelRouter | null; vectors: VectorIndex }
) {
  const shards = { RESEARCH_PROJECT_1: env.RESEARCH_PROJECT_1 };
  const data = new D1ResearchStore(
    env.RESEARCH_CONTROL,
    env.RESEARCH_PROJECT_2
      ? { ...shards, RESEARCH_PROJECT_2: env.RESEARCH_PROJECT_2 }
      : shards
  );
  const pipeline = new D1PipelineStore(env.RESEARCH_CONTROL);
  const audit: PipelineAudit = (event) => data.insert('audit', [event]);
  const blobs = new R2BlobStore(env.RESEARCH_BLOBS);
  const enabled = env.RESEARCH_APP === 'true' && providers.models !== null;
  const artifacts = new R2BlobStore(env.RESEARCH_BLOBS, 'pipeline');
  const stages =
    providers.models &&
    createStageHandlers({
      data,
      blobs,
      artifacts,
      models: providers.models,
      vectors: providers.vectors,
      writeResult: data.writePipelineResult.bind(data),
    });

  return {
    data,
    blobs,
    pipeline,
    audit,
    async enqueue(projectId: string, documentId: string) {
      if (!enabled || !validId(projectId) || !validId(documentId)) return null;
      const fence = await pipeline.getFence(projectId);
      if (!fence?.enabled) return null;
      const policy = await data.get('policies', projectId, projectId);
      const boundary = 'cloudflare-test';
      if (
        !policy ||
        !allowsCloudflareModel(
          {
            policy,
            modelId: researchModels.extract,
            hostId: gatewayModelHost.id,
            boundary,
          },
          'extract'
        ) ||
        !allowsCloudflareModel(
          {
            policy,
            modelId: researchModels.embed,
            hostId: gatewayModelHost.id,
            boundary,
          },
          'embed'
        )
      )
        return null;
      const document = await data.get('documents', projectId, documentId);
      if (!document) return null;
      return enqueuePipeline(
        pipeline,
        new CloudflareQueue(env.RESEARCH_QUEUE),
        {
          projectId,
          documentId,
          boundary,
          sourceRevision: await documentSourceRevision(document),
          extractModelId: researchModels.extract,
          extractHostId: gatewayModelHost.id,
          embedModelId: researchModels.embed,
          embedHostId: gatewayModelHost.id,
          promptVersion: extractionPromptVersion,
        }
      );
    },
    async queue(batch: MessageBatch<unknown>) {
      await consumeQueue(
        batch,
        pipeline,
        async (params) => {
          const result = await env.RESEARCH_WORKFLOW.createBatch({
            instances: [{ id: params.runId, params }],
          });
          if (
            result.created[0]?.id !== params.runId &&
            !result.errors.some(
              (error) => error.code === 10405 && error.id === params.runId
            )
          ) {
            throw new Error('Research workflow start failed');
          }
        },
        enabled,
        clock.now,
        audit
      );
    },
    async workflow(payload: unknown, instanceId: string, step: WorkflowStep) {
      const runId = runIdFrom(payload);
      if (!enabled || !stages || !runId || runId !== instanceId) return;
      for (const stage of pipelineStages) {
        const key = pipelineStepKey(runId, stage);
        try {
          const advance = await step.do(
            key,
            {
              retries: { limit: 1, delay: '65 seconds', backoff: 'constant' },
              timeout: '40 seconds',
            },
            async () => {
              await executePipelineStage(
                pipeline,
                clock,
                runId,
                stage,
                stages[stage],
                audit
              );
              const run = await pipeline.getRun(runId);
              return (
                run?.status === 'ready' &&
                run.stage === nextPipelineStage(stage)
              );
            }
          );
          if (!advance) return;
        } catch {
          await step.sleep(`${key}:lease-expiry`, '65 seconds');
          await step.do(
            `${key}:abandon`,
            {
              retries: { limit: 1, delay: '5 seconds', backoff: 'constant' },
              timeout: '15 seconds',
            },
            async () => {
              await abandonPipelineStage(pipeline, clock, runId, stage, audit);
            }
          );
          return;
        }
      }
    },
  };
}

export function makeRuntime(env: Env) {
  return buildRuntime(env, {
    models: createAiGatewayRouter(env),
    vectors: new VectorizeIndex(env.RESEARCH_VECTORS),
  });
}
