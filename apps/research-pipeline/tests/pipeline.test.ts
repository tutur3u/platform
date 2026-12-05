import { expect, test, vi } from 'vitest';
import {
  documentSourceRevision,
  enqueuePipeline,
  executePipelineStage,
  ingestDocument,
  pipelineStages,
  type PipelineMessage,
  type PipelineStage,
  type StageOperation,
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
import { consumeQueue, startWorkflow } from '../src/delivery';
import { createStageHandlers } from '../src/stages';
import { buildRuntime, makeRuntime } from '../src/worker-runtime';

const host = {
  id: 'example-host',
  displayName: 'Example Inference',
  kind: 'gateway-routed-third-party' as const,
};

async function setup(name = 'facts.txt', mediaType = 'text/plain') {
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
    executePipelineStage(state, clock, run.id, stage, handlers[stage]);
  return {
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

test('one queue and Workflow start, four successful steps, and no scheduling after completion', async () => {
  const t = await setup();
  const create = vi.fn(async () => {});
  await enqueuePipeline(t.state, t.queue, t.request);
  await startWorkflow(t.state, create, t.run.id);
  await startWorkflow(t.state, create, t.run.id);
  for (const stage of pipelineStages) {
    await t.execute(stage);
    await t.execute(stage);
  }
  await startWorkflow(t.state, create, t.run.id);
  await enqueuePipeline(t.state, t.queue, t.request);
  expect(await t.state.getRun(t.run.id)).toMatchObject({ status: 'completed' });
  expect(t.queue.messages).toHaveLength(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(t.model.calls.map(({ purpose }) => purpose)).toEqual([
    'extract',
    'embed',
  ]);
  expect(t.vectorUpsert).toHaveBeenCalledTimes(1);
  expect(t.documents()).toBe(1);
  expect(t.sourceRead).toHaveBeenCalledTimes(1);
  expect(t.artifactRead).toHaveBeenCalledTimes(3);
  expect(t.artifactWrite).toHaveBeenCalledTimes(3);
  expect(t.writeResult).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ groundedCount: 1, edgeCount: 1 }),
    expect.objectContaining({
      facts: [expect.objectContaining({ reviewStatus: 'pending' })],
    })
  );
});

test.each([
  ['unknown.xyz', 'application/octet-stream', 'unknown-type'],
  ['needs-prep.pdf', 'application/pdf', 'preparation-required'],
])(
  '%s is retained and ends before model, vector, or result work',
  async (name, contentType, reason) => {
    const t = await setup(name, contentType);
    for (const stage of pipelineStages) await t.execute(stage);
    expect(await t.state.getRun(t.run.id)).toMatchObject({
      status: 'skipped',
      reason,
    });
    expect(t.model.calls).toHaveLength(0);
    expect(t.vectorUpsert).not.toHaveBeenCalled();
    expect(t.writeResult).not.toHaveBeenCalled();
  }
);

const protectedEffects = [
  ['read', 'document-read', 'documents'],
  ['read', 'source-read', 'sourceRead'],
  ['read', 'artifact-write', 'artifactWrite'],
  ['extract', 'artifact-read', 'artifactRead'],
  ['extract', 'model-extract', 'model'],
  ['extract', 'artifact-write', 'artifactWrite'],
  ['link', 'artifact-read', 'artifactRead'],
  ['link', 'artifact-write', 'artifactWrite'],
  ['score', 'artifact-read', 'artifactRead'],
  ['score', 'model-embed', 'model'],
  ['score', 'vector-upsert', 'vectorUpsert'],
  ['score', 'result-write', 'writeResult'],
] as const satisfies readonly [PipelineStage, StageOperation, string][];

test.each(protectedEffects)(
  'a stop at %s / %s cancels the effect across retries',
  async (targetStage, operation, effect) => {
    const t = await setup();
    function counted(): number {
      if (effect === 'documents') return t.documents();
      if (effect === 'model') return t.model.calls.length;
      return t[effect].mock.calls.length;
    }
    let callsAtStop: number | undefined;
    const permit = t.state.permit.bind(t.state);
    vi.spyOn(t.state, 'permit').mockImplementation(
      async (attempt, actual, now) => {
        if (attempt.run.stage === targetStage && actual === operation) {
          callsAtStop = counted();
          await t.state.setFence('project', 1, 0);
        }
        return permit(attempt, actual, now);
      }
    );
    for (const stage of pipelineStages) await t.execute(stage);
    expect(callsAtStop).toBeDefined();
    expect(counted()).toBe(callsAtStop);
    expect(await t.state.getRun(t.run.id)).toMatchObject({
      stage: targetStage,
      status: 'stopped',
    });
    await t.state.setFence('project', 2, 5);
    await t.execute(targetStage);
    expect(counted()).toBe(callsAtStop);
  }
);

test('a result failure retries a bounded number of billable calls and keeps a single logical vector ID', async () => {
  const t = await setup();
  t.writeResult.mockRejectedValueOnce(
    new Error('interrupted before publishing')
  );
  for (const stage of ['read', 'extract', 'link'] as const)
    await t.execute(stage);
  await expect(t.execute('score')).rejects.toThrow('retry');
  expect(await t.state.getRun(t.run.id)).toMatchObject({
    stage: 'score',
    attempt: 1,
    status: 'ready',
  });
  await t.execute('score');
  await t.execute('score');
  expect(t.model.calls.map(({ purpose }) => purpose)).toEqual([
    'extract',
    'embed',
    'embed',
  ]);
  expect(t.vectorUpsert).toHaveBeenCalledTimes(2);
  expect(t.vectorUpsert.mock.calls[0]).toEqual(t.vectorUpsert.mock.calls[1]);
  expect(t.writeResult).toHaveBeenCalledTimes(2);
  expect(await t.state.getRun(t.run.id)).toMatchObject({
    stage: 'score',
    status: 'completed',
  });
});

const delivery = (body: unknown, attempts: number) => ({
  body,
  attempts,
  ack: vi.fn(),
  retry: vi.fn(),
});
const batch = (...messages: ReturnType<typeof delivery>[]) =>
  ({ messages }) as unknown as MessageBatch<unknown>;

test('Queue retries start once and durably ignores terminal, malformed, stopped and disabled work', async () => {
  const t = await setup();
  const create = vi.fn(async () => {
    throw new Error('fixture');
  });
  const first = delivery({ runId: t.run.id }, 1);
  const second = delivery({ runId: t.run.id }, 2);
  const malformed = delivery({ runId: 'invalid id' }, 1);
  const disabled = delivery({ runId: t.run.id }, 1);
  await consumeQueue(
    batch(disabled),
    t.state,
    create,
    false,
    t.clock.now.bind(t.clock)
  );
  expect(disabled.ack).toHaveBeenCalledOnce();
  expect(create).not.toHaveBeenCalled();
  await consumeQueue(
    batch(first),
    t.state,
    create,
    true,
    t.clock.now.bind(t.clock)
  );
  expect(first.retry).toHaveBeenCalledOnce();
  await consumeQueue(
    batch(second),
    t.state,
    create,
    true,
    t.clock.now.bind(t.clock)
  );
  expect(second.ack).toHaveBeenCalledOnce();
  expect(await t.state.getRun(t.run.id)).toMatchObject({ status: 'failed' });
  await consumeQueue(
    batch(malformed, second),
    t.state,
    create,
    true,
    t.clock.now.bind(t.clock)
  );
  expect(malformed.ack).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledTimes(2);
  const restarted = await setup();
  await restarted.state.setFence('project', 1, 0);
  await consumeQueue(
    batch(delivery({ runId: restarted.run.id }, 1)),
    restarted.state,
    create,
    true,
    restarted.clock.now.bind(restarted.clock)
  );
  expect(create).toHaveBeenCalledTimes(2);
});

test('the Worker flag rejects ingress and Workflow events before touching bound storage', async () => {
  const prepare = vi.fn(() => {
    throw new Error('unexpected control write');
  });
  const runtime = buildRuntime(
    {
      RESEARCH_APP: 'false',
      RESEARCH_CONTROL: { prepare },
    } as unknown as Parameters<typeof buildRuntime>[0],
    { models: new MemoryModelRouter([]) } as Parameters<typeof buildRuntime>[1]
  );
  expect(await runtime.enqueue('project', 'document')).toBeNull();
  const id = '1'.repeat(64);
  const step = { do: vi.fn(), sleep: vi.fn() } as unknown as Parameters<
    typeof runtime.workflow
  >[2];
  await runtime.workflow({ runId: id }, id, step);
  expect(step.do).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
});

test('an unconfigured Gateway holds enabled ingress and Workflow before touching D1 or making an inference request', async () => {
  const prepare = vi.fn(() => {
    throw new Error('unexpected control query');
  });
  const runtime = makeRuntime({
    RESEARCH_APP: 'true',
    RESEARCH_CONTROL: { prepare },
  } as unknown as Parameters<typeof makeRuntime>[0]);
  expect(await runtime.enqueue('project', 'document')).toBeNull();
  const id = '1'.repeat(64);
  const step = { do: vi.fn(), sleep: vi.fn() } as unknown as Parameters<
    typeof runtime.workflow
  >[2];
  await runtime.workflow({ runId: id }, id, step);
  expect(step.do).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
});
