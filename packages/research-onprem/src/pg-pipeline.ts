import {
  nextPipelineStage,
  pipelineLimits,
  stageOperations,
  validRunBudget,
  type Attempt,
  type DeliveryOperation,
  type PipelineFence,
  type PipelineRequest,
  type PipelineRun,
  type PipelineStage,
  type PipelineStore,
  type StageOperation,
  type StageResult,
} from '@tuturuuu/research-core';
import {
  controlSchema as c,
  isMissingSchema,
  numeric,
  withSchema,
  type SqlClient,
} from './sql';

/** Data boundaries the on-prem pipeline admits; `cloudflare-test` runs on Cloudflare. */
export const onPremBoundaries = ['our-machines', 'client-machines'] as const;

const runColumns = `
  id, project_id AS "projectId", document_id AS "documentId",
  source_revision AS "sourceRevision", boundary,
  extract_model_id AS "extractModelId", extract_host_id AS "extractHostId",
  embed_model_id AS "embedModelId", embed_host_id AS "embedHostId",
  prompt_version AS "promptVersion", epoch, stage, attempt,
  leased_until AS "leasedUntil", status, artifact, reason
`;
const activeRun = `EXISTS (
  SELECT 1 FROM ${c}.active_pipeline_fences f
  WHERE f.project_id = r.project_id AND f.epoch = r.epoch AND f.boundary = r.boundary
)`;

type RunRow = Omit<PipelineRun, 'artifact' | 'reason'> & {
  artifact: string | null;
  reason: string | null;
};

function readRun(row: RunRow | undefined): PipelineRun | null {
  if (!row) return null;
  return {
    ...row,
    epoch: numeric(row.epoch),
    attempt: numeric(row.attempt),
    leasedUntil: numeric(row.leasedUntil),
    artifact: row.artifact ?? undefined,
    reason: row.reason ?? undefined,
  };
}

function readFence(row: {
  epoch: unknown;
  enabled: unknown;
  remainingRuns: unknown;
}): PipelineFence {
  return {
    epoch: numeric(row.epoch),
    enabled: row.enabled === true,
    remainingRuns: numeric(row.remainingRuns),
  };
}

function deliveryPrefix(operation: DeliveryOperation): 'queue' | 'workflow' {
  return operation === 'queue-send' ? 'queue' : 'workflow';
}

/**
 * Postgres implementation of the research-core `PipelineStore`: the durable
 * stop fence, run budget, per-stage attempt cap and per-operation permits of
 * the D1 store, with the same transitions. A run is active only while its
 * project, policy, shard and fence epoch are live; anything else reads as
 * `stopped`/`fence-closed`.
 */
export class PostgresPipelineStore implements PipelineStore {
  constructor(private readonly sql: SqlClient) {}

  async getFence(projectId: string): Promise<PipelineFence | null> {
    try {
      const { rows } = await this.sql.query<{
        epoch: unknown;
        enabled: unknown;
        remainingRuns: unknown;
      }>(
        `SELECT base.epoch, live.epoch IS NOT NULL AS enabled,
           coalesce(live.remaining_runs, 0) AS "remainingRuns"
         FROM ${c}.pipeline_fences base
         LEFT JOIN ${c}.active_pipeline_fences live USING (project_id)
         WHERE base.project_id = $1`,
        [projectId]
      );
      return rows[0] ? readFence(rows[0]) : null;
    } catch (error) {
      if (isMissingSchema(error)) return null;
      throw error;
    }
  }

  async setFence(
    projectId: string,
    expectedEpoch: number,
    maxRuns: number
  ): Promise<PipelineFence | null> {
    if (!validRunBudget(maxRuns)) throw new RangeError('Invalid run budget');
    const { rows } = await withSchema(() =>
      this.sql.query<{
        epoch: unknown;
        enabled: unknown;
        remainingRuns: unknown;
      }>(
        `UPDATE ${c}.pipeline_fences f
         SET epoch = epoch + 1, enabled = $1::int > 0, remaining_runs = $1::int
         WHERE project_id = $2 AND epoch = $3
           AND ($1::int = 0 OR EXISTS (
             SELECT 1 FROM ${c}.projects p
             JOIN ${c}.policies policy USING (project_id)
             JOIN ${c}.project_shards shard USING (project_id)
             WHERE p.project_id = f.project_id
               AND p.body->'enabled' = 'true'::jsonb
               AND policy.body->>'dataBoundary' IN ('our-machines', 'client-machines')
               AND shard.writes_enabled
           ))
         RETURNING epoch, enabled, remaining_runs AS "remainingRuns"`,
        [maxRuns, projectId, expectedEpoch]
      )
    );
    return rows[0] ? readFence(rows[0]) : null;
  }

  async reserve(
    request: PipelineRequest,
    runId: string,
    epoch: number
  ): Promise<PipelineRun | null> {
    if (!(onPremBoundaries as readonly string[]).includes(request.boundary))
      return null;
    return withSchema(() =>
      this.sql.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO ${c}.pipeline_runs (
             id, project_id, document_id, source_revision, boundary,
             extract_model_id, extract_host_id, embed_model_id, embed_host_id,
             prompt_version, epoch
           )
           SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
           FROM ${c}.active_pipeline_fences f
           WHERE f.project_id = $2 AND f.epoch = $11 AND f.remaining_runs > 0
             AND f.boundary = $5
             AND EXISTS (SELECT 1 FROM ${c}.policy_model_allowlist a
               WHERE a.project_id = f.project_id AND a.model_id = $6 AND a.host_id = $7)
             AND EXISTS (SELECT 1 FROM ${c}.policy_model_allowlist a
               WHERE a.project_id = f.project_id AND a.model_id = $8 AND a.host_id = $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            runId,
            request.projectId,
            request.documentId,
            request.sourceRevision,
            request.boundary,
            request.extractModelId,
            request.extractHostId,
            request.embedModelId,
            request.embedHostId,
            request.promptVersion,
            epoch,
          ]
        );
        const { rows } = await tx.query<RunRow>(
          `SELECT ${runColumns} FROM ${c}.pipeline_runs r
           WHERE id = $1 AND project_id = $2 AND epoch = $3 AND ${activeRun}`,
          [runId, request.projectId, epoch]
        );
        return readRun(rows[0]);
      })
    );
  }

  async getRun(runId: string): Promise<PipelineRun | null> {
    const { rows } = await withSchema(() =>
      this.sql.query<RunRow & { active: boolean }>(
        `SELECT ${runColumns}, ${activeRun} AS active FROM ${c}.pipeline_runs r WHERE id = $1`,
        [runId]
      )
    );
    const row = rows[0];
    if (!row) return null;
    const { active, ...stored } = row;
    if (!active && (stored.status === 'ready' || stored.status === 'running')) {
      stored.status = 'stopped';
      stored.reason = 'fence-closed';
    }
    return readRun(stored);
  }

  async claim(
    runId: string,
    stage: PipelineStage,
    now: number
  ): Promise<Attempt | null> {
    const { rows } = await withSchema(() =>
      this.sql.query<RunRow>(
        `UPDATE ${c}.pipeline_runs r
         SET attempt = attempt + 1, status = 'running', leased_until = $1
         WHERE id = $2 AND stage = $3 AND status IN ('ready', 'running')
           AND leased_until <= $4 AND attempt < $5 AND ${activeRun}
         RETURNING ${runColumns}`,
        [
          now + pipelineLimits.leaseMs,
          runId,
          stage,
          now,
          pipelineLimits.attemptsPerStage,
        ]
      )
    );
    const run = readRun(rows[0]);
    return run ? { run } : null;
  }

  async permit(
    attempt: Attempt,
    operation: StageOperation,
    now: number
  ): Promise<boolean> {
    const { id, stage, attempt: number } = attempt.run;
    if (
      !(stageOperations[stage] as readonly StageOperation[]).includes(operation)
    )
      return false;
    const { rows } = await withSchema(() =>
      this.sql.query(
        `INSERT INTO ${c}.pipeline_permits (run_id, stage, attempt, operation)
         SELECT id, stage, attempt, $1 FROM ${c}.pipeline_runs r
         WHERE id = $2 AND stage = $3 AND attempt = $4 AND status = 'running'
           AND leased_until > $5 AND ${activeRun}
         ON CONFLICT DO NOTHING
         RETURNING 1 AS admitted`,
        [operation, id, stage, number, now]
      )
    );
    return rows.length > 0;
  }

  async permitDelivery(
    runId: string,
    operation: DeliveryOperation
  ): Promise<boolean> {
    const prefix = deliveryPrefix(operation);
    const { rows } = await withSchema(() =>
      this.sql.query(
        `UPDATE ${c}.pipeline_runs r SET ${prefix}_count = ${prefix}_count + 1
         WHERE id = $1 AND stage = 'read' AND status = 'ready' AND attempt = 0
           AND ${activeRun} AND NOT ${prefix}_confirmed AND ${prefix}_count < $2
           AND ($3 = 'queue' OR queue_count > 0)
         RETURNING 1 AS admitted`,
        [runId, pipelineLimits.attemptsPerDelivery, prefix]
      )
    );
    return rows.length > 0;
  }

  async confirmDelivery(
    runId: string,
    operation: DeliveryOperation
  ): Promise<void> {
    const prefix = deliveryPrefix(operation);
    await withSchema(() =>
      this.sql.query(
        `UPDATE ${c}.pipeline_runs SET ${prefix}_confirmed = true
         WHERE id = $1 AND ${prefix}_count > 0`,
        [runId]
      )
    );
  }

  async finish(attempt: Attempt, result: StageResult): Promise<void> {
    const { run } = attempt;
    const next =
      result.status === 'advance' ? nextPipelineStage(run.stage) : undefined;
    if (result.status === 'advance' && !next)
      throw new TypeError('Terminal stage cannot advance');
    const status =
      result.status === 'advance' || result.status === 'retry'
        ? 'ready'
        : result.status;
    const reason = 'reason' in result ? result.reason : null;
    await withSchema(() =>
      this.sql.query(
        `UPDATE ${c}.pipeline_runs r SET
           status = CASE WHEN ${activeRun} THEN $1 ELSE 'stopped' END,
           reason = CASE WHEN ${activeRun} THEN $2 ELSE 'fence-closed' END,
           stage = CASE WHEN ${activeRun} THEN $3 ELSE stage END,
           attempt = CASE WHEN ${activeRun} THEN $4::int ELSE attempt END,
           artifact = CASE WHEN ${activeRun} THEN $5 ELSE artifact END,
           leased_until = 0
         WHERE id = $6 AND stage = $7 AND attempt = $8 AND status = 'running'`,
        [
          status,
          reason,
          next ?? run.stage,
          next ? 0 : run.attempt,
          result.status === 'advance'
            ? result.artifact
            : (run.artifact ?? null),
          run.id,
          run.stage,
          run.attempt,
        ]
      )
    );
  }

  async abandon(
    runId: string,
    stage: PipelineStage,
    now: number
  ): Promise<void> {
    await withSchema(() =>
      this.sql.query(
        `UPDATE ${c}.pipeline_runs r SET leased_until = 0,
           status = CASE WHEN ${activeRun} THEN 'failed' ELSE 'stopped' END,
           reason = CASE WHEN ${activeRun} THEN 'attempts-exhausted' ELSE 'fence-closed' END
         WHERE id = $1 AND stage = $2 AND status IN ('ready', 'running')
           AND leased_until <= $3`,
        [runId, stage, now]
      )
    );
  }
}
