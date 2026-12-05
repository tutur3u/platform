import {
  enqueuePipeline,
  fenceTrippedAction,
  pipelineLimits,
  type PipelineRequest,
  type PipelineStage,
  type StageHandler,
} from '@tuturuuu/research-core';
import { MemoryClock } from '@tuturuuu/research-core/memory';
import { expect, test } from 'vitest';
import {
  drainPipelineQueue,
  PostgresPipelineQueue,
  PostgresPipelineStore,
  PostgresResearchStore,
  queueLimits,
} from '../src';
import { postgresFixture, seedPostgresProject } from './helpers/pglite';

const host = {
  id: 'gpu-01',
  displayName:
    'Lab GPU 01, our GPU node at gpu-01.research.example.com (Cloudflare Tunnel)',
  kind: 'our-gpu-node' as const,
};
const request: PipelineRequest = {
  projectId: 'example',
  documentId: 'd1',
  sourceRevision: 'rev-1',
  boundary: 'our-machines',
  extractModelId: 'extract-model',
  extractHostId: host.id,
  embedModelId: 'embed-model',
  embedHostId: host.id,
  promptVersion: 'lumen-extract-v1',
};

async function setup(maxRuns = 5) {
  const { sql } = await postgresFixture();
  await seedPostgresProject(sql, 'example', 'our-machines', [
    { modelId: 'extract-model', host },
    { modelId: 'embed-model', host },
  ]);
  const clock = new MemoryClock(1_000_000);
  const pipeline = new PostgresPipelineStore(sql);
  const store = new PostgresResearchStore(sql);
  const queue = new PostgresPipelineQueue(sql, clock);
  await pipeline.setFence('example', 0, maxRuns);
  const calls: Record<PipelineStage, number> = {
    read: 0,
    extract: 0,
    link: 0,
    score: 0,
  };
  const behaviour: Partial<Record<PipelineStage, StageHandler>> = {};
  const handler =
    (stage: PipelineStage): StageHandler =>
    async (run, withPermit) => {
      calls[stage]++;
      const custom = behaviour[stage];
      if (custom) return custom(run, withPermit);
      if (stage === 'score') return { status: 'completed' };
      return { status: 'advance', artifact: `${stage}-artifact` };
    };
  const handlers = {
    read: handler('read'),
    extract: handler('extract'),
    link: handler('link'),
    score: handler('score'),
  };
  const drain = (maxMessages?: number) =>
    drainPipelineQueue({
      queue,
      pipeline,
      clock,
      handlers,
      audit: (event) => store.insert('audit', [event]),
      ...(maxMessages ? { maxMessages } : {}),
    });
  const audits = async () =>
    (
      await sql.query<{ body: { action: string; subjectId: string } }>(
        'SELECT body FROM research_control.audit'
      )
    ).rows.map((r) => r.body);
  return { sql, clock, pipeline, queue, calls, behaviour, drain, audits };
}

test('runs every stage once, then a repeated send or drain does nothing', async () => {
  const { pipeline, queue, calls, drain } = await setup();
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  await queue.send({ runId: run.id });
  expect(await drain()).toEqual({
    received: 1,
    acked: 1,
    retried: 0,
    abandoned: 0,
    stageExecutions: 4,
  });
  expect(calls).toEqual({ read: 1, extract: 1, link: 1, score: 1 });
  expect(await pipeline.getRun(run.id)).toMatchObject({
    status: 'completed',
    stage: 'score',
  });
  await queue.send({ runId: run.id });
  expect((await drain()).received).toBe(0);
  expect(calls.read).toBe(1);
});

test('a failing stage gets one more attempt on redelivery and then fails: two handler calls in total', async () => {
  const { pipeline, queue, calls, behaviour, clock, drain } = await setup();
  behaviour.read = async () => {
    throw new Error('model server down');
  };
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  expect(await drain()).toMatchObject({ received: 1, retried: 1, acked: 0 });
  expect((await drain()).received).toBe(0); // invisible until the lease and slack pass
  clock.time += queueLimits.visibilityMs;
  expect(await drain()).toMatchObject({ received: 1, acked: 1, retried: 0 });
  expect(calls.read).toBe(pipelineLimits.attemptsPerStage);
  expect(calls.extract).toBe(0);
  expect(await pipeline.getRun(run.id)).toMatchObject({
    status: 'failed',
    reason: 'attempts-exhausted',
  });
  clock.time += queueLimits.visibilityMs;
  expect((await drain()).received).toBe(0);
});

test('a stage still asking for a retry when deliveries are spent is abandoned, not redelivered', async () => {
  const { pipeline, queue, calls, behaviour, clock, drain } = await setup();
  behaviour.read = async () => ({ status: 'retry', reason: 'upstream-busy' });
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  expect(await drain()).toMatchObject({ retried: 1 });
  clock.time += queueLimits.visibilityMs;
  expect(await drain()).toMatchObject({ received: 1, abandoned: 1, acked: 1 });
  expect(calls.read).toBe(pipelineLimits.attemptsPerDelivery);
  expect(await pipeline.getRun(run.id)).toMatchObject({
    status: 'failed',
    reason: 'attempts-exhausted',
  });
  clock.time += queueLimits.visibilityMs;
  expect(await queue.receive(10)).toEqual([]);
});

test('closing the fence mid-run stops the run, audits it once and runs no later stage', async () => {
  const { pipeline, queue, calls, behaviour, clock, drain, audits } =
    await setup();
  behaviour.extract = async () => {
    await pipeline.setFence('example', 1, 0);
    throw new Error('stopped by the operator');
  };
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  expect(await drain()).toMatchObject({
    received: 1,
    acked: 1,
    retried: 0,
    stageExecutions: 2,
  });
  expect(calls).toEqual({ read: 1, extract: 1, link: 0, score: 0 });
  expect(await pipeline.getRun(run.id)).toMatchObject({
    status: 'stopped',
    reason: 'fence-closed',
    stage: 'extract',
  });
  expect(await audits()).toEqual([
    expect.objectContaining({ action: fenceTrippedAction, subjectId: run.id }),
  ]);
  await pipeline.setFence('example', 2, 1);
  await queue.send({ runId: run.id });
  clock.time += queueLimits.visibilityMs;
  await drain();
  expect(calls.extract).toBe(1);
  expect(await audits()).toHaveLength(1);
});

test('a run stopped before its first stage is audited and acked without any handler call', async () => {
  const { pipeline, queue, calls, drain, audits } = await setup();
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  await pipeline.setFence('example', 1, 0);
  expect(await drain()).toMatchObject({
    received: 1,
    acked: 1,
    retried: 0,
    stageExecutions: 1,
  });
  expect(calls).toEqual({ read: 0, extract: 0, link: 0, score: 0 });
  expect(await audits()).toEqual([
    expect.objectContaining({ action: fenceTrippedAction, subjectId: run.id }),
  ]);
});

test('a message a crashed worker held through both deliveries is reaped and its stage abandoned', async () => {
  const { pipeline, queue, calls, clock, drain } = await setup();
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  expect(await queue.receive(1)).toEqual([{ runId: run.id, deliveries: 1 }]);
  clock.time += queueLimits.visibilityMs;
  expect(await queue.receive(1)).toEqual([{ runId: run.id, deliveries: 2 }]);
  clock.time += queueLimits.visibilityMs;
  expect(await queue.receive(1)).toEqual([]);
  expect(await drain()).toMatchObject({ received: 0, abandoned: 1 });
  expect(calls.read).toBe(0);
  expect(await pipeline.getRun(run.id)).toMatchObject({
    status: 'failed',
    reason: 'attempts-exhausted',
  });
});

test('a drain processes at most maxMessages messages and leases with SKIP LOCKED', async () => {
  const { pipeline, queue, drain, sql } = await setup(20);
  for (let i = 0; i < 15; i++)
    await enqueuePipeline(pipeline, queue, { ...request, documentId: `d${i}` });
  sql.statements.length = 0;
  expect(await drain(12)).toMatchObject({
    received: 12,
    acked: 12,
    stageExecutions: 48,
  });
  expect(sql.statements.some((s) => s.includes('FOR UPDATE SKIP LOCKED'))).toBe(
    true
  );
  expect(await drain(500)).toMatchObject({ received: 3 });
  expect((await drain()).received).toBe(0);
});

test('the queue refuses malformed messages and batch sizes', async () => {
  const { queue } = await setup();
  await expect(queue.send({ runId: 'not-a-run' })).rejects.toThrow(
    'Invalid pipeline message'
  );
  await expect(queue.receive(0)).rejects.toThrow(RangeError);
  await expect(queue.receive(queueLimits.batch + 1)).rejects.toThrow(
    RangeError
  );
});

test('a retry after the last delivery marks the message dead, never ready again', async () => {
  const { pipeline, queue, sql, clock } = await setup();
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  const first = await queue.receive(1);
  await queue.retry(first[0]!, 0);
  const state = async () =>
    (
      await sql.query<{ state: string; deliveries: number }>(
        'SELECT state, deliveries FROM research_control.pipeline_queue WHERE run_id = $1',
        [run.id]
      )
    ).rows[0];
  expect(await state()).toEqual({ state: 'ready', deliveries: 1 });
  const second = await queue.receive(1);
  expect(second).toEqual([{ runId: run.id, deliveries: 2 }]);
  await queue.retry(second[0]!, 0);
  expect(await state()).toEqual({ state: 'dead', deliveries: 2 });
  clock.time += queueLimits.visibilityMs;
  expect(await queue.receive(10)).toEqual([]);
  expect(await queue.reapExpired()).toEqual([]);
});

test('a fresh run takes its workflow-start permit once, and a run without one never starts', async () => {
  const { pipeline, queue, sql, calls, drain } = await setup();
  const permit = async (id: string) =>
    (
      await sql.query<{ count: number; confirmed: boolean }>(
        `SELECT workflow_count AS count, workflow_confirmed AS confirmed
         FROM research_control.pipeline_runs WHERE id = $1`,
        [id]
      )
    ).rows[0];
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  expect(await drain()).toMatchObject({ received: 1, acked: 1 });
  expect(await permit(run.id)).toEqual({ count: 1, confirmed: true });
  expect(calls.read).toBe(1);

  const spent = (await enqueuePipeline(pipeline, queue, {
    ...request,
    documentId: 'd2',
  }))!;
  await sql.query(
    `UPDATE research_control.pipeline_runs SET workflow_count = 2 WHERE id = $1`,
    [spent.id]
  );
  expect(await drain()).toMatchObject({
    received: 1,
    acked: 1,
    stageExecutions: 0,
  });
  expect(calls.read).toBe(1);
  expect(await permit(spent.id)).toEqual({ count: 2, confirmed: false });
});

test('a non-on-prem boundary is refused before any database statement', async () => {
  const { pipeline, sql } = await setup();
  const before = sql.statements.length;
  expect(
    await pipeline.reserve(
      { ...request, boundary: 'cloudflare-test' },
      'a'.repeat(64),
      1
    )
  ).toBeNull();
  expect(sql.statements.length).toBe(before);
});
