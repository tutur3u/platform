import { vi } from 'vitest';
import {
  documentSourceRevision,
  enqueuePipeline,
  executePipelineStage,
  ingestDocument,
  type AuditEvent,
  type PipelineMessage,
  type PipelineStage,
} from '@tuturuuu/research-core';
import {
  MemoryBlobStore,
  MemoryClock,
  MemoryModelRouter,
  MemoryPipelineStore,
  MemoryQueue,
  MemoryStore,
  MemoryVectorIndex,
  SequentialIdentity,
} from '@tuturuuu/research-core/memory';
import { createStageHandlers } from '../src/stages';

export const host = {
  id: 'example-host',
  displayName: 'Example Inference',
  kind: 'gateway-routed-third-party' as const,
};

export async function setup(name = 'facts.txt', mediaType = 'text/plain') {
  const projectId = 'project';
  const data = new MemoryStore();
  const blobs = new MemoryBlobStore();
  const artifacts = new MemoryBlobStore();
  const clock = new MemoryClock();
  await data.put('projects', {
    id: projectId,
    workspaceId: 'workspace',
    name: 'Example',
    enabled: true,
    createdAt: 0,
  });
  await data.put('policies', {
    projectId,
    dataBoundary: 'cloudflare-test',
    allowedModels: ['extract', 'embed'].map((modelId) => ({ modelId, host })),
    embedAllowedApps: [],
  });
  const document = await ingestDocument(
    {
      projectId,
      name,
      mediaType,
      bytes: new TextEncoder().encode('North owns South.'),
    },
    { store: data, blobs, clock, identity: new SequentialIdentity() }
  );
  const state = new MemoryPipelineStore(data);
  await state.setFence(projectId, 0, 5);
  const queue = new MemoryQueue<PipelineMessage>();
  const request = {
    projectId,
    documentId: document.id,
    sourceRevision: await documentSourceRevision(document),
    extractModelId: 'extract',
    extractHostId: host.id,
    embedModelId: 'embed',
    embedHostId: host.id,
    boundary: 'cloudflare-test' as const,
    promptVersion: 'v1',
  };
  const run = (await enqueuePipeline(state, queue, request))!;
  const model = new MemoryModelRouter(
    [
      {
        id: 'extract',
        host,
        purpose: 'extract',
        openness: 'open',
        boundaries: ['cloudflare-test'],
      },
      {
        id: 'embed',
        host,
        purpose: 'embed',
        openness: 'open',
        boundaries: ['cloudflare-test'],
      },
    ],
    [
      {
        claim: 'North owns South',
        page: 1,
        quote: 'North owns South',
        confidence: 0.9,
        entities: [
          { kind: 'organization', name: 'North' },
          { kind: 'organization', name: 'South' },
        ],
        relations: [{ from: 0, to: 1, relation: 'owns' }],
      },
    ],
    [0.5]
  );
  const vectors = new MemoryVectorIndex();
  const writeResult = vi.fn(async () => {});
  const vectorUpsert = vi.spyOn(vectors, 'upsert');
  const sourceRead = vi.spyOn(blobs, 'get');
  const artifactRead = vi.spyOn(artifacts, 'get');
  const artifactWrite = vi.spyOn(artifacts, 'put');
  const documentRead = vi.spyOn(data, 'get');
  const audit = vi.fn((event: AuditEvent) => data.insert('audit', [event]));
  const handlers = createStageHandlers({
    data,
    blobs,
    artifacts,
    models: model,
    vectors,
    writeResult,
  });
  const documents = () =>
    documentRead.mock.calls.filter(([table]) => table === 'documents').length;
  const execute = (stage: PipelineStage) =>
    executePipelineStage(state, clock, run.id, stage, handlers[stage], audit);
  return {
    audit,
    data,
    artifacts,
    document,
    state,
    queue,
    run,
    request,
    clock,
    model,
    vectorUpsert,
    sourceRead,
    artifactRead,
    artifactWrite,
    documents,
    writeResult,
    execute,
  };
}
