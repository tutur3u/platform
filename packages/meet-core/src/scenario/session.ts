import 'server-only';
import { z } from 'zod';
import { type ScenarioInput, scenarioSchema } from '../parley/contracts';
import { parleyDatabase } from '../parley/database';

export const scenarioSessionModeSchema = z.enum(['dedicated', 'activity']);
export type ScenarioSessionMode = z.infer<typeof scenarioSessionModeSchema>;

export type ScenarioPublicRole = {
  name: string;
  controller: 'human' | 'ai' | 'observer';
};

/** Allowlisted public scenario projection: never instructions, role briefs, rubric, or references. */
export type ScenarioPublicCard = {
  revision: number;
  title: string;
  category: string | null;
  briefing: string;
  roles: ScenarioPublicRole[];
};

export type ScenarioSessionRecord = {
  meetingId: string;
  scenarioId: string;
  revision: number;
  snapshot: ScenarioInput;
  createdBy: string;
  createdAt: string;
  sessionMode: ScenarioSessionMode;
};

export class ScenarioSessionUnavailableError extends Error {
  readonly status = 503;
  readonly code = 'MEET_SCENARIO_UNAVAILABLE';
  constructor(message = 'Scenario access unavailable') {
    super(message);
    this.name = 'ScenarioSessionUnavailableError';
  }
}

export class ScenarioSnapshotConflictError extends Error {
  readonly status = 409;
  readonly code = 'MEET_SCENARIO_LOCKED';
  constructor(message = 'Scenario snapshot already locked for this meeting') {
    super(message);
    this.name = 'ScenarioSnapshotConflictError';
  }
}

export class ScenarioNotFoundError extends Error {
  readonly status = 404;
  constructor(message = 'Scenario not found') {
    super(message);
    this.name = 'ScenarioNotFoundError';
  }
}

export type ScenarioDatabase = Awaited<ReturnType<typeof parleyDatabase>>;

export type ScenarioSessionSources = {
  db?: ScenarioDatabase;
};

const sessionRowSchema = z.object({
  meeting_id: z.uuid(),
  scenario_id: z.uuid(),
  scenario_revision: z.number().int().positive(),
  snapshot: scenarioSchema,
  created_by: z.uuid(),
  created_at: z.string(),
  session_mode: scenarioSessionModeSchema.optional(),
});

const publishedScenarioRowSchema = scenarioSchema.extend({
  id: z.uuid(),
  revision: z.number().int().positive(),
  enabled: z.literal(true),
});

async function resolveDb(sources?: ScenarioSessionSources) {
  return sources?.db ?? (await parleyDatabase());
}

/**
 * Reads the immutable scenario session row for a meeting without caching.
 * Pre-migration 42703 (missing session_mode column) falls back to legacy columns
 * and classifies existing rows as 'dedicated' (fail-closed toward stricter access).
 * Every other DB/schema error (including 42P01 and PGRST205) throws.
 */
export async function getScenarioSession(
  meetingId: string,
  sources?: ScenarioSessionSources
): Promise<ScenarioSessionRecord | null> {
  const db = await resolveDb(sources);
  const { data, error } = await db
    .schema('private')
    .from('parley_sessions')
    .select(
      'meeting_id, scenario_id, scenario_revision, snapshot, created_by, created_at, session_mode'
    )
    .eq('meeting_id', meetingId)
    .maybeSingle();

  let row: unknown = data;
  let fallbackDedicated = false;
  if (error?.code === '42703') {
    const legacy = await db
      .schema('private')
      .from('parley_sessions')
      .select(
        'meeting_id, scenario_id, scenario_revision, snapshot, created_by, created_at'
      )
      .eq('meeting_id', meetingId)
      .maybeSingle();
    if (legacy.error)
      throw new ScenarioSessionUnavailableError('Scenario session unavailable');
    row = legacy.data;
    fallbackDedicated = true;
  } else if (error) {
    throw new ScenarioSessionUnavailableError('Scenario session unavailable');
  }

  if (!row) return null;
  const parsed = sessionRowSchema.safeParse(row);
  if (!parsed.success)
    throw new ScenarioSessionUnavailableError('Scenario session unavailable');
  const sessionMode = fallbackDedicated
    ? 'dedicated'
    : parsed.data.session_mode;
  if (!sessionMode)
    throw new ScenarioSessionUnavailableError('Scenario session unavailable');

  return {
    meetingId: parsed.data.meeting_id,
    scenarioId: parsed.data.scenario_id,
    revision: parsed.data.scenario_revision,
    snapshot: parsed.data.snapshot,
    createdBy: parsed.data.created_by,
    createdAt: parsed.data.created_at,
    sessionMode,
  };
}

/**
 * Per-request classification of a meeting's scenario mode without caching.
 * Pre-migration 42703 defaults existing rows to 'dedicated'. Every other error
 * (including 42P01 and PGRST205) throws so callers fail closed with 503.
 */
export async function getScenarioSessionMode(
  meetingId: string,
  sources?: ScenarioSessionSources
): Promise<ScenarioSessionMode | null> {
  const db = await resolveDb(sources);
  const { data, error } = await db
    .schema('private')
    .from('parley_sessions')
    .select('session_mode')
    .eq('meeting_id', meetingId)
    .maybeSingle();

  if (error?.code === '42703') {
    const legacy = await db
      .schema('private')
      .from('parley_sessions')
      .select('meeting_id')
      .eq('meeting_id', meetingId)
      .maybeSingle();
    if (legacy.error)
      throw new ScenarioSessionUnavailableError('Scenario access unavailable');
    return legacy.data ? 'dedicated' : null;
  }
  if (error)
    throw new ScenarioSessionUnavailableError('Scenario access unavailable');
  if (!data) return null;

  const parsed = scenarioSessionModeSchema.safeParse(
    (data as { session_mode?: unknown }).session_mode
  );
  if (!parsed.success)
    throw new ScenarioSessionUnavailableError('Scenario access unavailable');
  return parsed.data;
}

/** True only for dedicated scenario rooms (strict D1 allowlist). Fails closed on error. */
export async function isScenarioMeeting(
  meetingId: string,
  sources?: ScenarioSessionSources
): Promise<boolean> {
  return (await getScenarioSessionMode(meetingId, sources)) === 'dedicated';
}

/** Projects only public fields from a scenario snapshot; strips all private fields. */
export function scenarioPublicCard(
  session: Pick<ScenarioSessionRecord, 'revision' | 'snapshot'>
): ScenarioPublicCard {
  const category = session.snapshot.category.trim();
  return {
    revision: session.revision,
    title: session.snapshot.title,
    category: category || null,
    briefing: session.snapshot.briefing,
    roles: session.snapshot.roles.map(({ name, controller }) => ({
      name,
      controller,
    })),
  };
}

/**
 * Checks whether a scenario session exists for the meeting and whether `userId`
 * created it. Fails closed with 503 on DB error.
 */
export async function readScenarioFacilitatorOwnership(
  meetingId: string,
  userId: string,
  sources?: ScenarioSessionSources
): Promise<{ exists: boolean; isFacilitator: boolean }> {
  const db = await resolveDb(sources);
  const { data, error } = await db
    .schema('private')
    .from('parley_sessions')
    .select('created_by')
    .eq('meeting_id', meetingId)
    .maybeSingle();
  if (error)
    throw new ScenarioSessionUnavailableError('Scenario access unavailable');
  if (!data) return { exists: false, isFacilitator: false };
  return { exists: true, isFacilitator: data.created_by === userId };
}

/**
 * Write-once lock for an ordinary Meet room running Scenario practice.
 * Uses INSERT ONLY with session_mode='activity':
 * - 23505 (row already exists, dedicated or activity) -> 409 conflict.
 * - 42703 (pre-migration missing session_mode column) -> 503 fail closed; NEVER retries without session_mode.
 */
export async function createActivityScenarioSnapshot(
  input: { meetingId: string; scenarioId: string; userId: string },
  sources?: ScenarioSessionSources
): Promise<{ created: true; session: ScenarioSessionRecord }> {
  const db = await resolveDb(sources);
  const { data: scenarioRow, error: scenarioError } = await db
    .schema('private')
    .from('parley_scenarios')
    .select(
      'id, title, category, briefing, instructions, roles, rubric, enabled, revision, created_by, created_at, updated_at'
    )
    .eq('id', input.scenarioId)
    .eq('enabled', true)
    .maybeSingle();

  if (scenarioError)
    throw new ScenarioSessionUnavailableError('Scenario snapshot unavailable');
  if (!scenarioRow) throw new ScenarioNotFoundError('Scenario not found');

  const parsedScenario = publishedScenarioRowSchema.safeParse(scenarioRow);
  if (!parsedScenario.success)
    throw new ScenarioSessionUnavailableError('Scenario snapshot unavailable');

  const insertRow = {
    meeting_id: input.meetingId,
    scenario_id: parsedScenario.data.id,
    scenario_revision: parsedScenario.data.revision,
    snapshot: scenarioRow,
    created_by: input.userId,
    session_mode: 'activity' as const,
  };
  const { data: inserted, error: insertError } = await db
    .schema('private')
    .from('parley_sessions')
    // Generated Supabase types predate the session_mode column until db:types regenerates.
    .insert(insertRow as never)
    .select(
      'meeting_id, scenario_id, scenario_revision, snapshot, created_by, created_at, session_mode'
    )
    .single();

  if (insertError) {
    if (insertError.code === '23505')
      throw new ScenarioSnapshotConflictError(
        'Scenario snapshot already locked for this meeting'
      );
    // Pre-migration 42703 must fail closed 503 and never insert an unqualified row.
    throw new ScenarioSessionUnavailableError('Scenario snapshot unavailable');
  }

  const parsedInserted = sessionRowSchema.safeParse(inserted);
  if (
    !parsedInserted.success ||
    parsedInserted.data.session_mode !== 'activity'
  )
    throw new ScenarioSessionUnavailableError('Scenario snapshot unavailable');

  return {
    created: true,
    session: {
      meetingId: parsedInserted.data.meeting_id,
      scenarioId: parsedInserted.data.scenario_id,
      revision: parsedInserted.data.scenario_revision,
      snapshot: parsedInserted.data.snapshot,
      createdBy: parsedInserted.data.created_by,
      createdAt: parsedInserted.data.created_at,
      sessionMode: 'activity',
    },
  };
}
