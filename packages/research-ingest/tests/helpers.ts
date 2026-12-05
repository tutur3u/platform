import type { ModelDescriptor, ProjectPolicy } from '@tuturuuu/research-core';
import {
  MemoryBlobStore,
  MemoryClock,
  MemoryPipelineStore,
  MemoryStore,
  SequentialIdentity,
} from '@tuturuuu/research-core/memory';
import type { GroundTruth } from '@tuturuuu/research-generator';
import {
  BoundedRecognizer,
  MemoryRecognitionRouter,
  type IngestLimits,
  type NormalizedArtifact,
} from '../src';
import { sha256 as coreSha } from '@tuturuuu/research-core';

export const gpuHost = {
  id: 'lab-gpu-1',
  displayName: 'Tuturuuu GPU node lab-gpu-1',
  kind: 'our-gpu-node' as const,
};
export const ocrModel: ModelDescriptor = {
  id: 'qwen2.5-vl-7b-instruct',
  host: gpuHost,
  purpose: 'ocr',
  openness: 'open',
  boundaries: ['our-machines'],
};
export const audioModel: ModelDescriptor = {
  id: 'whisper-large-v3',
  host: gpuHost,
  purpose: 'transcribe',
  openness: 'open',
  boundaries: ['our-machines'],
};

export async function setup(
  options: { allow?: ModelDescriptor[]; fence?: number } = {}
) {
  const store = new MemoryStore();
  await store.put('projects', {
    id: 'p',
    workspaceId: 'w',
    name: 'Lumen',
    enabled: true,
    createdAt: 0,
  });
  const policy: ProjectPolicy = {
    projectId: 'p',
    dataBoundary: 'our-machines',
    allowedModels: (options.allow ?? [ocrModel, audioModel]).map((model) => ({
      modelId: model.id,
      host: model.host,
    })),
    embedAllowedApps: [],
  };
  await store.put('policies', policy);
  const pipeline = new MemoryPipelineStore(store);
  if (options.fence !== 0) await pipeline.setFence('p', 0, options.fence ?? 10);
  const blobs = new MemoryBlobStore();
  return {
    store,
    policy,
    pipeline,
    blobs,
    clock: new MemoryClock(1),
    identity: new SequentialIdentity('doc'),
  };
}

export function oracleRouter(
  truth: Pick<GroundTruth, 'images'>,
  transcript = 'Ghi âm cuộc họp tuân thủ.'
) {
  const bySha = new Map(
    truth.images.map((image) => [image.sha256, image.lines])
  );
  return new MemoryRecognitionRouter([ocrModel, audioModel], {
    ocr: async (image) =>
      (bySha.get(await coreSha(image.bytes)) ?? []).map((text, index) => ({
        text,
        bbox: { x: 0.05, y: 0.05 + index * 0.1, w: 0.9, h: 0.08 },
      })),
    transcribe: () => [{ text: transcript, startSeconds: 0, endSeconds: 2.5 }],
  });
}

export async function recognizer(
  env: Awaited<ReturnType<typeof setup>>,
  router: MemoryRecognitionRouter,
  limits: Partial<IngestLimits> = {}
) {
  return BoundedRecognizer.open({
    router,
    policy: env.policy,
    models: {
      ocr: { modelId: ocrModel.id, hostId: gpuHost.id },
      transcribe: { modelId: audioModel.id, hostId: gpuHost.id },
    },
    pipeline: env.pipeline,
    limits: {
      maxModelCallsPerRun: 500,
      maxModelPagesPerDocument: 24,
      modelAttempts: 2,
      ...limits,
    },
  });
}

export async function artifact(
  env: Awaited<ReturnType<typeof setup>>,
  key: string
): Promise<NormalizedArtifact> {
  const bytes = await env.blobs.get('p', key, 64 * 1024 * 1024);
  if (!bytes) throw new Error(`missing ${key}`);
  return JSON.parse(new TextDecoder().decode(bytes)) as NormalizedArtifact;
}

export const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
