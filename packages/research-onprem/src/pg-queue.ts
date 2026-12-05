import {
  abandonPipelineStage,
  executePipelineStage,
  nextPipelineStage,
  pipelineLimits,
  pipelineRunIdPattern,
  pipelineStages,
  type Clock,
  type PipelineAudit,
  type PipelineMessage,
  type PipelineStage,
  type PipelineStore,
  type Queue,
  type StageHandler,
} from '@tuturuuu/research-core';
import { controlSchema as c, numeric, withSchema, type SqlClient } from './sql';

export interface LeasedMessage {
  runId: string;
  /** Deliveries so far, including this one (1-based). */
  deliveries: number;
}

/** Per-drain caps; a drain never processes more than this many messages. */
export const queueLimits = {
  batch: 10,
  maxMessagesPerDrain: 100,
  /** A leased message becomes visible again after the stage lease plus slack. */
  visibilityMs: pipelineLimits.leaseMs + 5_000,
} as const;

/**
 * Postgres-backed pipeline queue. `send` is idempotent per run (one row per
 * run ID), deliveries are capped at `pipelineLimits.attemptsPerDelivery`, and
 * `receive` leases rows with `FOR UPDATE SKIP LOCKED` so concurrent workers
 * never take the same message.
 */
export class PostgresPipelineQueue implements Queue<PipelineMessage> {
  constructor(
    private readonly sql: SqlClient,
    private readonly clock: Clock
  ) {}

  async send(message: PipelineMessage): Promise<void> {
    if (!pipelineRunIdPattern.test(message?.runId ?? ''))
      throw new TypeError('Invalid pipeline message');
    await withSchema(() =>
      this.sql.query(
        `INSERT INTO ${c}.pipeline_queue (run_id) VALUES ($1)
         ON CONFLICT (run_id) DO NOTHING`,
        [message.runId]
      )
    );
  }

  async receive(limit: number = queueLimits.batch): Promise<LeasedMessage[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > queueLimits.batch)
      throw new RangeError('Invalid queue batch');
    const now = this.clock.now();
    const { rows } = await withSchema(() =>
      this.sql.query<{ runId: string; deliveries: unknown }>(
        `UPDATE ${c}.pipeline_queue q
         SET state = 'leased', deliveries = q.deliveries + 1, visible_at = $1
         WHERE q.run_id IN (
           SELECT run_id FROM ${c}.pipeline_queue
           WHERE state IN ('ready', 'leased') AND visible_at <= $2 AND deliveries < $3
           ORDER BY visible_at, run_id
           LIMIT $4
           FOR UPDATE SKIP LOCKED
         )
         RETURNING q.run_id AS "runId", q.deliveries`,
        [
          now + queueLimits.visibilityMs,
          now,
          pipelineLimits.attemptsPerDelivery,
          limit,
        ]
      )
    );
    return rows
      .map((row) => ({ runId: row.runId, deliveries: numeric(row.deliveries) }))
      .sort((a, b) => (a.runId < b.runId ? -1 : 1));
  }

  /**
   * Marks dead the leased messages whose last delivery's visibility expired
   * (a worker crashed holding them) and returns their run IDs, so the caller
   * can abandon their stage instead of leaving the run leased forever.
   */
  async reapExpired(limit: number = queueLimits.batch): Promise<string[]> {
    const { rows } = await withSchema(() =>
      this.sql.query<{ runId: string }>(
        `UPDATE ${c}.pipeline_queue q SET state = 'dead'
         WHERE q.run_id IN (
           SELECT run_id FROM ${c}.pipeline_queue
           WHERE state = 'leased' AND deliveries >= $1 AND visible_at <= $2
           ORDER BY visible_at, run_id
           LIMIT $3
           FOR UPDATE SKIP LOCKED
         )
         RETURNING q.run_id AS "runId"`,
        [pipelineLimits.attemptsPerDelivery, this.clock.now(), limit]
      )
    );
    return rows.map((row) => row.runId).sort();
  }

  async ack(message: LeasedMessage): Promise<void> {
    await this.settle(message, 'done', 0);
  }

  /** Makes the message visible again later, or dead once its deliveries are spent. */
  async retry(message: LeasedMessage, delayMs: number): Promise<void> {
    await this.settle(
      message,
      message.deliveries >= pipelineLimits.attemptsPerDelivery
        ? 'dead'
        : 'ready',
      this.clock.now() + delayMs
    );
  }

  private async settle(
    message: LeasedMessage,
    state: 'done' | 'ready' | 'dead',
    visibleAt: number
  ): Promise<void> {
    await withSchema(() =>
      this.sql.query(
        `UPDATE ${c}.pipeline_queue SET state = $1, visible_at = $2
         WHERE run_id = $3 AND deliveries = $4 AND state = 'leased'`,
        [state, visibleAt, message.runId, message.deliveries]
      )
    );
  }
}

export interface DrainCounts {
  received: number;
  acked: number;
  retried: number;
  abandoned: number;
  stageExecutions: number;
}

export interface DrainOptions {
  queue: PostgresPipelineQueue;
  pipeline: PipelineStore;
  clock: Clock;
  handlers: Readonly<Record<PipelineStage, StageHandler>>;
  audit: PipelineAudit;
  maxMessages?: number;
}

/**
 * Drains at most `maxMessages` queue messages (capped at 100). Each run goes
 * through its remaining stages with research-core's `executePipelineStage`,
 * so the durable stop fence, per-stage attempt cap, permits and the
 * `pipeline.fence-tripped` audit event behave as on Cloudflare. A stage that
 * asks for a retry puts the message back once; when its deliveries are spent
 * the stage is abandoned (and a fence stop audited) and the message acked.
 */
export async function drainPipelineQueue(
  options: DrainOptions
): Promise<DrainCounts> {
  const { queue, pipeline, clock, handlers, audit } = options;
  const max = Math.min(
    options.maxMessages ?? queueLimits.maxMessagesPerDrain,
    queueLimits.maxMessagesPerDrain
  );
  if (!Number.isSafeInteger(max) || max < 1)
    throw new RangeError('Invalid drain size');
  const counts: DrainCounts = {
    received: 0,
    acked: 0,
    retried: 0,
    abandoned: 0,
    stageExecutions: 0,
  };
  for (const runId of await queue.reapExpired()) {
    const run = await pipeline.getRun(runId);
    if (run)
      await abandonPipelineStage(pipeline, clock, runId, run.stage, audit);
    counts.abandoned++;
  }
  while (counts.received < max) {
    const batch = await queue.receive(
      Math.min(queueLimits.batch, max - counts.received)
    );
    if (batch.length === 0) break;
    for (const message of batch) {
      counts.received++;
      const stage = await runMessage(message, options, counts);
      if (stage === null) {
        await queue.ack(message);
        counts.acked++;
      } else if (message.deliveries < pipelineLimits.attemptsPerDelivery) {
        await queue.retry(message, queueLimits.visibilityMs);
        counts.retried++;
      } else {
        await abandonPipelineStage(
          pipeline,
          clock,
          message.runId,
          stage,
          audit
        );
        await queue.ack(message);
        counts.abandoned++;
        counts.acked++;
      }
    }
  }
  return counts;
}

/** Returns null when the message is finished, or the stage that needs a retry. */
async function runMessage(
  message: LeasedMessage,
  { pipeline, clock, handlers, audit }: DrainOptions,
  counts: DrainCounts
): Promise<PipelineStage | null> {
  const run = await pipeline.getRun(message.runId);
  if (!run) return null;
  if (run.stage === 'read' && run.attempt === 0 && run.status === 'ready') {
    if (!(await pipeline.permitDelivery(run.id, 'workflow-start'))) return null;
    await pipeline.confirmDelivery(run.id, 'workflow-start');
  }
  for (
    let stage: PipelineStage | undefined = run.stage;
    stage;
    stage = nextPipelineStage(stage)
  ) {
    if (!pipelineStages.includes(stage)) return null;
    counts.stageExecutions++;
    try {
      await executePipelineStage(
        pipeline,
        clock,
        run.id,
        stage,
        handlers[stage],
        audit
      );
    } catch {
      // A PipelineRetry or a transient store error: one more delivery at most.
      return stage;
    }
    const after = await pipeline.getRun(run.id);
    if (after?.status !== 'ready' || after.stage !== nextPipelineStage(stage))
      return null;
  }
  return null;
}
