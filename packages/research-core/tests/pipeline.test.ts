import { expect, test, vi } from 'vitest';
import {
  abandonPipelineStage,
  enqueuePipeline,
  executePipelineStage,
  fenceTrippedAction,
  pipelineAuditActor,
  pipelineLimits,
  type AuditEvent,
  type PipelineRequest,
  type StageHandler,
} from '../src';
import {
  MemoryClock,
  MemoryPipelineStore,
  MemoryQueue,
  MemoryStore,
} from '../src/memory';

const host = {
  id: 'example-host',
  displayName: 'Example Inference',
  kind: 'gateway-routed-third-party' as const,
};

const request: PipelineRequest = {
  projectId: 'project',
  documentId: 'document',
  sourceRevision: 'revision',
  boundary: 'cloudflare-test',
  extractModelId: 'extract',
  extractHostId: host.id,
  embedModelId: 'embed',
  embedHostId: host.id,
  promptVersion: 'prompt',
};

const noAudit = async () => {};

async function setup() {
  const data = new MemoryStore();
  await data.put('projects', {
    id: 'project',
    name: 'Project',
    workspaceId: 'workspace',
    enabled: true,
    createdAt: 0,
  });
  const policy = {
    projectId: 'project',
    dataBoundary: 'cloudflare-test' as const,
    allowedModels: ['extract', 'embed'].map((modelId) => ({ modelId, host })),
    embedAllowedApps: [],
  };
  await data.put('policies', policy);
  const store = new MemoryPipelineStore(data);
  const queue = new MemoryQueue();
  return { data, policy, store, queue, clock: new MemoryClock() };
}

test('new projects are closed, run budgets are finite, and delivery is idempotent', async () => {
  const { store, queue } = await setup();
  expect(await enqueuePipeline(store, queue, request)).toBeNull();
  await expect(store.setFence('project', 0, 101)).rejects.toThrow('run budget');
  expect(await store.setFence('project', 1, 1)).toBeNull();
  expect(await store.setFence('project', 0, 1)).toEqual({
    epoch: 1,
    enabled: true,
    remainingRuns: 1,
  });
  const first = await enqueuePipeline(store, queue, request);
  expect(first?.status).toBe('ready');
  expect(await enqueuePipeline(store, queue, request)).toEqual(first);
  expect(queue.messages).toHaveLength(1);
  expect(
    await enqueuePipeline(store, queue, { ...request, documentId: 'next' })
  ).toBeNull();
});

test('a generation closes between reservation and queue send and old runs cannot revive', async () => {
  const { store, queue } = await setup();
  await store.setFence('project', 0, 1);
  const reserve = store.reserve.bind(store);
  store.reserve = async (...args) => {
    const run = await reserve(...args);
    await store.setFence('project', 1, 0);
    return run;
  };
  const run = await enqueuePipeline(store, queue, request);
  expect(run).not.toBeNull();
  expect(queue.messages).toEqual([]);
  await store.setFence('project', 2, 1);
  expect(await store.permitDelivery(run!.id, 'queue-send')).toBe(false);
  expect(await store.claim(run!.id, 'read', 0)).toBeNull();
});

test('a purchase permit is spent once, and lease replacement fences the stale attempt', async () => {
  const { store, queue, clock } = await setup();
  await store.setFence('project', 0, 1);
  const run = (await enqueuePipeline(store, queue, request))!;
  const old = (await store.claim(run.id, 'read', clock.now()))!;
  expect(await store.claim(run.id, 'read', clock.now())).toBeNull();
  expect(await store.permit(old, 'source-read', clock.now())).toBe(true);
  expect(await store.permit(old, 'source-read', clock.now())).toBe(false);
  expect(await store.permit(old, 'model-extract', clock.now())).toBe(false);
  clock.time = pipelineLimits.leaseMs;
  expect(await store.permit(old, 'artifact-write', clock.now())).toBe(false);

  const replacement = (await store.claim(run.id, 'read', clock.now()))!;
  expect(replacement.run.attempt).toBe(2);
  await store.finish(old, { status: 'advance', artifact: 'stale' });
  expect(await store.permit(replacement, 'source-read', clock.now())).toBe(
    true
  );
  await store.finish(replacement, { status: 'advance', artifact: 'current' });
  expect(await store.getRun(run.id)).toMatchObject({
    stage: 'extract',
    artifact: 'current',
    attempt: 0,
  });
  expect(await store.claim(run.id, 'read', clock.now())).toBeNull();
});

test('the retry budget and terminal stages suppress later spend and duplicate deliveries', async () => {
  const { store, queue, clock } = await setup();
  await store.setFence('project', 0, 1);
  const run = (await enqueuePipeline(store, queue, request))!;
  let effects = 0;
  const fail = async (
    _run: typeof run,
    permit: Parameters<Parameters<typeof executePipelineStage>[4]>[1]
  ) => {
    await permit('source-read', async () => {
      effects++;
      throw new Error('fixture');
    });
    return { status: 'advance' as const, artifact: 'never' };
  };
  await expect(
    executePipelineStage(store, clock, run.id, 'read', fail, noAudit)
  ).rejects.toThrow('retry');
  await executePipelineStage(store, clock, run.id, 'read', fail, noAudit);
  await executePipelineStage(store, clock, run.id, 'read', fail, noAudit);
  expect(effects).toBe(2);
  expect(await store.getRun(run.id)).toMatchObject({
    status: 'failed',
    attempt: 2,
  });
  expect(await store.permitDelivery(run.id, 'workflow-start')).toBe(false);
  expect(await store.permitDelivery(run.id, 'queue-send')).toBe(false);
});

test('policy changes stop the epoch even if changed back before the next step', async () => {
  const { data, policy, store, queue } = await setup();
  await store.setFence('project', 0, 1);
  const run = (await enqueuePipeline(store, queue, request))!;
  const attempt = (await store.claim(run.id, 'read', 0))!;
  await data.put('policies', { ...policy, allowedModels: [] });
  await data.put('policies', policy);
  expect(await store.permit(attempt, 'source-read', 0)).toBe(false);
  await store.finish(attempt, { status: 'advance', artifact: 'discarded' });
  expect(await store.getRun(run.id)).toMatchObject({
    status: 'stopped',
    stage: 'read',
  });
});

test('a closed fence stops a failing stage unconditionally and audits the trip once', async () => {
  const { data, store, queue, clock } = await setup();
  await store.setFence('project', 0, 1);
  const run = (await enqueuePipeline(store, queue, request))!;
  const audit = vi.fn((event: AuditEvent) => data.insert('audit', [event]));
  let calls = 0;
  const handler: StageHandler = async () => {
    calls++;
    await store.setFence('project', 1, 0);
    throw new Error('provider timeout after the stop');
  };
  const finish = vi.spyOn(store, 'finish');
  // Resolves instead of throwing PipelineRetry: no retry past the fence.
  await executePipelineStage(store, clock, run.id, 'read', handler, audit);
  expect(finish).toHaveBeenCalledOnce();
  expect(finish.mock.calls[0]?.[1]).toEqual({
    status: 'stopped',
    reason: 'fence-closed',
  });
  // The attempt that saw the stop records it itself.
  expect(audit).toHaveBeenCalledOnce();
  expect(await store.getRun(run.id)).toMatchObject({
    status: 'stopped',
    reason: 'fence-closed',
    attempt: 1,
  });
  await executePipelineStage(store, clock, run.id, 'read', handler, audit);
  await store.setFence('project', 2, 1);
  await executePipelineStage(store, clock, run.id, 'read', handler, audit);
  expect(calls).toBe(1);
  expect(audit).toHaveBeenCalledWith({
    id: expect.stringMatching(/^[a-f0-9]{64}$/),
    projectId: 'project',
    actorId: pipelineAuditActor,
    action: fenceTrippedAction,
    subjectId: run.id,
    createdAt: clock.now(),
  });
  expect(new Set(audit.mock.calls.map(([event]) => event.id)).size).toBe(1);
  expect((await data.list('audit', 'project')).items).toHaveLength(1);
});

test('a stop observed on a live lease is audited and never awaits a retry', async () => {
  const { store, queue, clock } = await setup();
  await store.setFence('project', 0, 1);
  const run = (await enqueuePipeline(store, queue, request))!;
  expect(await store.claim(run.id, 'read', clock.now())).not.toBeNull();
  await store.setFence('project', 1, 0);
  const audit = vi.fn(noAudit);
  const handler = vi.fn<StageHandler>();
  await expect(
    executePipelineStage(store, clock, run.id, 'read', handler, audit)
  ).resolves.toBeUndefined();
  expect(handler).not.toHaveBeenCalled();
  expect(audit).toHaveBeenCalledOnce();
  expect(audit.mock.calls[0]?.[0]).toMatchObject({
    action: fenceTrippedAction,
    subjectId: run.id,
  });
});

test('abandoning a stage audits a fence stop but not an exhausted open run', async () => {
  const { store, queue, clock } = await setup();
  await store.setFence('project', 0, 2);
  const open = (await enqueuePipeline(store, queue, request))!;
  const audit = vi.fn(noAudit);
  await abandonPipelineStage(store, clock, open.id, 'read', audit);
  expect(await store.getRun(open.id)).toMatchObject({ status: 'failed' });
  expect(audit).not.toHaveBeenCalled();
  const stopped = (await enqueuePipeline(store, queue, {
    ...request,
    documentId: 'stopped',
  }))!;
  await store.setFence('project', 1, 0);
  await abandonPipelineStage(store, clock, stopped.id, 'read', audit);
  expect(audit).toHaveBeenCalledOnce();
  expect(audit.mock.calls[0]?.[0]).toMatchObject({ subjectId: stopped.id });
});
