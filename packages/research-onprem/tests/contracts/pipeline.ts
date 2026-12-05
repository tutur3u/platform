import {
  executePipelineStage,
  enqueuePipeline,
  fenceTrippedAction,
  PipelineRetry,
  pipelineLimits,
  type AuditEvent,
  type DataBoundary,
  type ModelHostKind,
  type PipelineRequest,
  type PipelineStore,
} from '@tuturuuu/research-core';
import { MemoryQueue } from '@tuturuuu/research-core/memory';
import { describe, expect, test } from 'vitest';

export interface PipelineFixture {
  pipeline: PipelineStore;
  boundary: DataBoundary;
  /** Registers project `example` with an allowlist on hosts of `kind`. */
  seed(
    models: readonly { modelId: string; hostId: string; kind: ModelHostKind }[]
  ): Promise<void>;
  /** Rewrites the policy body (any change must close the fence). */
  touchPolicy(): Promise<void>;
  disableShard(): Promise<void>;
}

const hostKinds: Record<DataBoundary, ModelHostKind> = {
  'cloudflare-test': 'gateway-routed-third-party',
  'our-machines': 'our-gpu-node',
  'client-machines': 'client-machines',
};

export function pipelineContract(
  name: string,
  setup: () => Promise<PipelineFixture>
) {
  async function ready(maxRuns = 2) {
    const fixture = await setup();
    const kind = hostKinds[fixture.boundary];
    await fixture.seed([
      { modelId: 'extract-model', hostId: 'host-a', kind },
      { modelId: 'embed-model', hostId: 'host-a', kind },
    ]);
    const fence = await fixture.pipeline.setFence('example', 0, maxRuns);
    const request: PipelineRequest = {
      projectId: 'example',
      documentId: 'd1',
      sourceRevision: 'rev-1',
      boundary: fixture.boundary,
      extractModelId: 'extract-model',
      extractHostId: 'host-a',
      embedModelId: 'embed-model',
      embedHostId: 'host-a',
      promptVersion: 'lumen-extract-v1',
    };
    return {
      ...fixture,
      fence,
      request,
      queue: new MemoryQueue<{ runId: string }>(),
    };
  }

  describe(`PipelineStore contract: ${name}`, () => {
    test('opens the fence only through the expected epoch and a valid budget', async () => {
      const { pipeline, fence } = await ready();
      expect(fence).toEqual({ epoch: 1, enabled: true, remainingRuns: 2 });
      expect(await pipeline.setFence('example', 0, 1)).toBeNull();
      await expect(pipeline.setFence('example', 1, 101)).rejects.toThrow(
        RangeError
      );
      await expect(pipeline.setFence('example', 1, -1)).rejects.toThrow(
        RangeError
      );
      expect(await pipeline.getFence('unknown')).toBeNull();
    });

    test('reserves runs only for allowlisted model hosts, within the run budget, once per run ID', async () => {
      const { pipeline, request, queue } = await ready(2);
      const run = await enqueuePipeline(pipeline, queue, request);
      expect(run).toMatchObject({
        stage: 'read',
        status: 'ready',
        attempt: 0,
        epoch: 1,
      });
      expect(await enqueuePipeline(pipeline, queue, request)).toMatchObject({
        id: run?.id,
      });
      expect(queue.messages).toHaveLength(1);
      expect(
        await enqueuePipeline(pipeline, queue, {
          ...request,
          extractHostId: 'host-b',
        })
      ).toBeNull();
      expect(
        await enqueuePipeline(pipeline, queue, {
          ...request,
          embedModelId: 'other',
        })
      ).toBeNull();
      expect(
        await enqueuePipeline(pipeline, queue, { ...request, documentId: 'd2' })
      ).not.toBeNull();
      expect((await pipeline.getFence('example'))?.remainingRuns).toBe(0);
      expect(
        await enqueuePipeline(pipeline, queue, { ...request, documentId: 'd3' })
      ).toBeNull();
    });

    test('refuses a run on another data boundary', async () => {
      const { pipeline, request, queue, boundary } = await ready();
      const other: DataBoundary =
        boundary === 'client-machines' ? 'our-machines' : 'client-machines';
      expect(
        await enqueuePipeline(pipeline, queue, { ...request, boundary: other })
      ).toBeNull();
    });

    test('bounds deliveries and permits each stage operation once per attempt', async () => {
      const { pipeline, request, queue } = await ready();
      const run = (await enqueuePipeline(pipeline, queue, request))!;
      expect(await pipeline.permitDelivery(run.id, 'queue-send')).toBe(false);
      expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(
        true
      );
      expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(
        true
      );
      expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(
        false
      );
      const attempt = (await pipeline.claim(run.id, 'read', 1_000))!;
      expect(attempt.run.attempt).toBe(1);
      expect(await pipeline.claim(run.id, 'read', 1_000)).toBeNull();
      expect(await pipeline.permit(attempt, 'document-read', 1_000)).toBe(true);
      expect(await pipeline.permit(attempt, 'document-read', 1_000)).toBe(
        false
      );
      expect(await pipeline.permit(attempt, 'model-extract', 1_000)).toBe(
        false
      );
      expect(
        await pipeline.permit(
          attempt,
          'source-read',
          1_000 + pipelineLimits.leaseMs
        )
      ).toBe(false);
      await pipeline.finish(attempt, { status: 'advance', artifact: 'a1' });
      expect(await pipeline.getRun(run.id)).toMatchObject({
        stage: 'extract',
        attempt: 0,
        status: 'ready',
        artifact: 'a1',
      });
    });

    test('caps attempts per stage and abandons an exhausted stage as failed', async () => {
      const { pipeline, request, queue } = await ready();
      const run = (await enqueuePipeline(pipeline, queue, request))!;
      for (
        let attempt = 1;
        attempt <= pipelineLimits.attemptsPerStage;
        attempt++
      ) {
        const claimed = (await pipeline.claim(run.id, 'read', attempt))!;
        expect(claimed.run.attempt).toBe(attempt);
        await pipeline.finish(claimed, {
          status: 'retry',
          reason: 'stage-error',
        });
      }
      expect(await pipeline.claim(run.id, 'read', 10)).toBeNull();
      await pipeline.abandon(run.id, 'read', 10);
      expect(await pipeline.getRun(run.id)).toMatchObject({
        status: 'failed',
        reason: 'attempts-exhausted',
      });
    });

    test('a closed fence stops runs, refuses claims and permits, and wins over a running attempt', async () => {
      const { pipeline, request, queue } = await ready();
      const run = (await enqueuePipeline(pipeline, queue, request))!;
      const attempt = (await pipeline.claim(run.id, 'read', 1))!;
      expect(await pipeline.setFence('example', 1, 0)).toMatchObject({
        epoch: 2,
        enabled: false,
      });
      expect(await pipeline.permit(attempt, 'document-read', 1)).toBe(false);
      await pipeline.finish(attempt, { status: 'advance', artifact: 'a1' });
      expect(await pipeline.getRun(run.id)).toMatchObject({
        status: 'stopped',
        reason: 'fence-closed',
        stage: 'read',
      });
      // Reopening starts a new epoch; the stopped run never resumes.
      await pipeline.setFence('example', 2, 1);
      expect(await pipeline.claim(run.id, 'read', 2)).toBeNull();
    });

    test('policy and shard changes close the fence', async () => {
      const policy = await ready();
      await policy.touchPolicy();
      expect((await policy.pipeline.getFence('example'))?.enabled).toBe(false);
      const shard = await ready();
      await shard.disableShard();
      expect((await shard.pipeline.getFence('example'))?.enabled).toBe(false);
      expect(await shard.pipeline.setFence('example', 1, 1)).toBeNull();
    });

    test('a stage that fails after the fence closes stops with exactly one audit event and no retry', async () => {
      const { pipeline, request, queue } = await ready();
      const run = (await enqueuePipeline(pipeline, queue, request))!;
      const events: AuditEvent[] = [];
      const audit = async (event: AuditEvent) => {
        if (!events.some(({ id }) => id === event.id)) events.push(event);
      };
      let handlerCalls = 0;
      const clock = { now: () => 5 };
      await executePipelineStage(
        pipeline,
        clock,
        run.id,
        'read',
        async () => {
          handlerCalls++;
          await pipeline.setFence('example', 1, 0);
          throw new Error('model outage');
        },
        audit
      );
      expect(await pipeline.getRun(run.id)).toMatchObject({
        status: 'stopped',
        reason: 'fence-closed',
      });
      expect(events.map((event) => event.action)).toEqual([fenceTrippedAction]);
      await executePipelineStage(
        pipeline,
        clock,
        run.id,
        'read',
        async () => {
          handlerCalls++;
          return { status: 'advance', artifact: 'x' };
        },
        audit
      );
      expect(handlerCalls).toBe(1);
      expect(events).toHaveLength(1);
    });

    test('a failing stage retries once, then fails without a third handler call', async () => {
      const { pipeline, request, queue } = await ready();
      const run = (await enqueuePipeline(pipeline, queue, request))!;
      let calls = 0;
      const handler = async () => {
        calls++;
        throw new Error('transient');
      };
      const clock = { now: () => 7 };
      await expect(
        executePipelineStage(
          pipeline,
          clock,
          run.id,
          'read',
          handler,
          async () => {}
        )
      ).rejects.toThrow(PipelineRetry);
      await executePipelineStage(
        pipeline,
        clock,
        run.id,
        'read',
        handler,
        async () => {}
      );
      await executePipelineStage(
        pipeline,
        clock,
        run.id,
        'read',
        handler,
        async () => {}
      );
      expect(calls).toBe(pipelineLimits.attemptsPerStage);
      expect(await pipeline.getRun(run.id)).toMatchObject({
        status: 'failed',
        reason: 'attempts-exhausted',
      });
    });
  });
}
