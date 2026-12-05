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
import { isMissingSchema, withSchema } from './d1-base';

const runColumns = `
  id, project_id AS projectId, document_id AS documentId, source_revision AS sourceRevision,
  boundary, extract_model_id AS extractModelId, extract_host_id AS extractHostId,
  embed_model_id AS embedModelId, embed_host_id AS embedHostId,
  prompt_version AS promptVersion, epoch, stage, attempt, leased_until AS leasedUntil,
  status, artifact, reason
`;
const activeRun = `EXISTS (
  SELECT 1 FROM active_pipeline_fences f WHERE f.project_id = pipeline_runs.project_id
    AND f.epoch = pipeline_runs.epoch
)`;

function deliveryPrefix(operation: DeliveryOperation): 'queue' | 'workflow' {
  return operation === 'queue-send' ? 'queue' : 'workflow';
}

function readRun(
  row:
    | (Omit<PipelineRun, 'artifact' | 'reason'> & {
        artifact: string | null;
        reason: string | null;
      })
    | null
): PipelineRun | null {
  return row
    ? {
        ...row,
        artifact: row.artifact ?? undefined,
        reason: row.reason ?? undefined,
      }
    : null;
}

export class D1PipelineStore implements PipelineStore {
  constructor(private readonly db: D1Database) {}

  async getFence(projectId: string): Promise<PipelineFence | null> {
    try {
      const row = await this.db
        .prepare(`
        SELECT base.epoch, live.epoch IS NOT NULL AS enabled,
          coalesce(live.remaining_runs, 0) AS remainingRuns
        FROM pipeline_fences base LEFT JOIN active_pipeline_fences live USING (project_id)
        WHERE base.project_id = ?
      `)
        .bind(projectId)
        .first<{ epoch: number; enabled: number; remainingRuns: number }>();
      return row ? { ...row, enabled: row.enabled === 1 } : null;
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
    const row = await withSchema(() =>
      this.db
        .prepare(`
      UPDATE pipeline_fences SET epoch = epoch + 1, enabled = ? > 0, remaining_runs = ?
      WHERE project_id = ? AND epoch = ?
        AND (? = 0 OR EXISTS (
          SELECT 1 FROM projects p
          JOIN policies policy USING (project_id)
          JOIN project_shards shard USING (project_id)
          WHERE p.project_id = pipeline_fences.project_id
            AND json_extract(p.body, '$.enabled') = 1
            AND json_extract(policy.body, '$.dataBoundary') = 'cloudflare-test'
            AND shard.writes_enabled = 1
        ))
      RETURNING epoch, enabled, remaining_runs AS remainingRuns
    `)
        .bind(maxRuns, maxRuns, projectId, expectedEpoch, maxRuns)
        .first<{ epoch: number; enabled: number; remainingRuns: number }>()
    );
    return row ? { ...row, enabled: row.enabled === 1 } : null;
  }

  async reserve(
    request: PipelineRequest,
    runId: string,
    epoch: number
  ): Promise<PipelineRun | null> {
    if (request.boundary !== 'cloudflare-test') return null;
    const {
      projectId,
      documentId,
      sourceRevision,
      boundary,
      extractModelId,
      extractHostId,
      embedModelId,
      embedHostId,
      promptVersion,
    } = request;
    const insert = this.db
      .prepare(`
      INSERT INTO pipeline_runs (
        id, project_id, document_id, source_revision, boundary,
        extract_model_id, extract_host_id, embed_model_id, embed_host_id, prompt_version, epoch
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      FROM active_pipeline_fences f
      WHERE f.project_id = ? AND f.epoch = ? AND f.remaining_runs > 0
        AND EXISTS (
          SELECT 1 FROM policy_model_allowlist
          WHERE project_id = f.project_id AND model_id = ? AND host_id = ?
            AND host_kind = 'gateway-routed-third-party'
        )
        AND EXISTS (
          SELECT 1 FROM policy_model_allowlist
          WHERE project_id = f.project_id AND model_id = ? AND host_id = ?
            AND host_kind = 'gateway-routed-third-party'
        )
      ON CONFLICT(id) DO NOTHING
    `)
      .bind(
        runId,
        projectId,
        documentId,
        sourceRevision,
        boundary,
        extractModelId,
        extractHostId,
        embedModelId,
        embedHostId,
        promptVersion,
        epoch,
        projectId,
        epoch,
        extractModelId,
        extractHostId,
        embedModelId,
        embedHostId
      );
    const read = this.db
      .prepare(`
      SELECT ${runColumns} FROM pipeline_runs WHERE id = ? AND project_id = ? AND epoch = ? AND ${activeRun}
    `)
      .bind(runId, projectId, epoch);
    const [, result] = await withSchema(() =>
      this.db.batch<Parameters<typeof readRun>[0]>([insert, read])
    );
    return readRun(result?.results[0] ?? null);
  }

  async getRun(runId: string): Promise<PipelineRun | null> {
    const row = await withSchema(() =>
      this.db
        .prepare(`
      SELECT ${runColumns}, ${activeRun} AS active FROM pipeline_runs WHERE id = ?
    `)
        .bind(runId)
        .first<
          NonNullable<Parameters<typeof readRun>[0]> & { active: number }
        >()
    );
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
    const row = await withSchema(() =>
      this.db
        .prepare(`
      UPDATE pipeline_runs SET attempt = attempt + 1, status = 'running', leased_until = ?
      WHERE id = ? AND stage = ? AND status IN ('ready', 'running')
        AND leased_until <= ? AND attempt < ? AND ${activeRun}
      RETURNING ${runColumns}
    `)
        .bind(
          now + pipelineLimits.leaseMs,
          runId,
          stage,
          now,
          pipelineLimits.attemptsPerStage
        )
        .first<NonNullable<Parameters<typeof readRun>[0]>>()
    );
    const run = readRun(row);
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
    const row = await withSchema(() =>
      this.db
        .prepare(`
      INSERT INTO pipeline_permits (run_id, stage, attempt, operation)
      SELECT id, stage, attempt, ? FROM pipeline_runs
      WHERE id = ? AND stage = ? AND attempt = ? AND status = 'running'
        AND leased_until > ? AND ${activeRun}
      ON CONFLICT DO NOTHING
      RETURNING 1 AS admitted
    `)
        .bind(operation, id, stage, number, now)
        .first()
    );
    return row !== null;
  }

  async permitDelivery(
    runId: string,
    operation: DeliveryOperation
  ): Promise<boolean> {
    const prefix = deliveryPrefix(operation);
    const row = await withSchema(() =>
      this.db
        .prepare(`
      UPDATE pipeline_runs SET ${prefix}_count = ${prefix}_count + 1
      WHERE id = ? AND stage = 'read' AND status = 'ready' AND attempt = 0 AND ${activeRun}
        AND ${prefix}_confirmed = 0 AND ${prefix}_count < ?
        AND (? = 'queue' OR queue_count > 0)
      RETURNING 1 AS admitted
    `)
        .bind(runId, pipelineLimits.attemptsPerDelivery, prefix)
        .first()
    );
    return row !== null;
  }

  async confirmDelivery(
    runId: string,
    operation: DeliveryOperation
  ): Promise<void> {
    const prefix = deliveryPrefix(operation);
    await withSchema(() =>
      this.db
        .prepare(`
      UPDATE pipeline_runs SET ${prefix}_confirmed = 1 WHERE id = ? AND ${prefix}_count > 0
    `)
        .bind(runId)
        .run()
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
      this.db
        .prepare(`
      UPDATE pipeline_runs SET
        status = CASE WHEN ${activeRun} THEN ? ELSE 'stopped' END,
        reason = CASE WHEN ${activeRun} THEN ? ELSE 'fence-closed' END,
        stage = CASE WHEN ${activeRun} THEN ? ELSE stage END,
        attempt = CASE WHEN ${activeRun} THEN ? ELSE attempt END,
        artifact = CASE WHEN ${activeRun} THEN ? ELSE artifact END,
        leased_until = 0
      WHERE id = ? AND stage = ? AND attempt = ? AND status = 'running'
    `)
        .bind(
          status,
          reason,
          next ?? run.stage,
          next ? 0 : run.attempt,
          result.status === 'advance'
            ? result.artifact
            : (run.artifact ?? null),
          run.id,
          run.stage,
          run.attempt
        )
        .run()
    );
  }

  async abandon(
    runId: string,
    stage: PipelineStage,
    now: number
  ): Promise<void> {
    await withSchema(() =>
      this.db
        .prepare(`
      UPDATE pipeline_runs SET leased_until = 0,
        status = CASE WHEN ${activeRun} THEN 'failed' ELSE 'stopped' END,
        reason = CASE WHEN ${activeRun} THEN 'attempts-exhausted' ELSE 'fence-closed' END
      WHERE id = ? AND stage = ? AND status IN ('ready', 'running') AND leased_until <= ?
    `)
        .bind(runId, stage, now)
        .run()
    );
  }
}
