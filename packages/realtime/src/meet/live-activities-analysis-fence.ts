import { z } from 'zod';
import {
  assessmentAnalysisScope,
  type AssessmentAnalysisScope,
  keepableReport,
  sameAssessmentAnalysisAttempt,
} from './live-activities-analysis-release';
import type { MeetRealtimeTokenPayload } from './primitives';
import { currentMiraRoomAcceptance } from './room-mira-acceptance';
import {
  consentRequired,
  DISPATCH_TTL_MS,
  type MiraRoomSources,
  miraRoomSourcesCurrent,
  settleMiraRoomWithdrawals,
} from './room-mira-choices';
import type { RoomServiceState } from './room-service';

/**
 * Admission for manager assessment analyses, per room and for every payer:
 * one run at a time, then a pause before the next. A run that never
 * finishes frees the room after `ttlMs`, so a lost Worker cannot hold it.
 */
export const ASSESSMENT_ANALYSIS_ADMISSION = {
  ttlMs: 300_000,
  cooldownMs: 60_000,
  /**
   * Provider requests one run may send in total, and at the same time. One
   * at a time bounds what a withdrawal can race to a single request.
   */
  dispatches: 4,
  concurrent: 1,
} as const;

export const ASSESSMENT_ANALYSIS_BUSY = 'ASSESSMENT_ANALYSIS_BUSY';

/**
 * One reserved analysis. Its sources are the authors whose votes and written
 * answers it carries, each bound to the exact room Mira choice revision it
 * was read under, so any later change of theirs fails every check below. A
 * run without sources is never current.
 */
export type AssessmentAnalysisRun = {
  requestId: string;
  requesterId: string;
  /** Room Mira acceptance the sources were read under. */
  acceptance: number;
  /** The attempt, questions and answer state the sources were read from. */
  scope?: AssessmentAnalysisScope;
  /** The prompt read has fixed the contributor set for this run. */
  prepared?: true;
  invalidated?: true;
  responseKeys?: (number | string)[];
  sources: MiraRoomSources;
  /** Active provider requests: lease id -> admitted at. */
  leases: Record<string, number>;
  dispatched: number;
  startedAt: number;
  finishedAt?: number;
};

declare module './room' {
  interface MeetRoomSnapshot {
    assessmentAnalysis?: AssessmentAnalysisRun;
  }
}

const requestId = z.uuid();
export const assessmentAnalysisFenceCommand = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('activities.assessment.analysis.dispatch'),
    requestId,
    leaseId: z.uuid(),
  }),
  z.object({
    action: z.literal('activities.assessment.analysis.check'),
    requestId,
    leaseId: z.uuid(),
  }),
  z.object({
    action: z.literal('activities.assessment.analysis.release'),
    requestId,
    leaseId: z.uuid(),
  }),
  z.object({
    action: z.literal('activities.assessment.analysis.confirm'),
    requestId,
  }),
  z.object({
    action: z.literal('activities.assessment.analysis.finish'),
    requestId,
    /** The settled report, kept for re-runs only when the run is current. */
    report: z.unknown().optional(),
  }),
]);

type Result = {
  state: RoomServiceState;
  body: unknown;
  status?: number;
  retryAfterSeconds?: number;
};

const accountOf = (token: MeetRealtimeTokenPayload) =>
  token.accountId ?? token.userId;

const activeLeases = (run: AssessmentAnalysisRun, now: number) =>
  Object.fromEntries(
    Object.entries(run.leases).filter(
      ([, admittedAt]) => now - admittedAt < DISPATCH_TTL_MS
    )
  );

/** When the room admits the next analysis; 0 when it does now. */
export function assessmentAnalysisAdmitsAt(
  state: RoomServiceState,
  now: number
) {
  const run = state.assessmentAnalysis;
  if (!run) return 0;
  const { ttlMs, cooldownMs } = ASSESSMENT_ANALYSIS_ADMISSION;
  const ended = Math.min(run.finishedAt ?? Infinity, run.startedAt + ttlMs);
  const next = ended + cooldownMs;
  return now < next ? next : 0;
}

export function busy(state: RoomServiceState, admitsAt: number, now: number) {
  const retryAfterSeconds = Math.max(1, Math.ceil((admitsAt - now) / 1000));
  return {
    state,
    body: {
      error: 'Mira is analyzing this assessment or just did. Try again soon.',
      code: ASSESSMENT_ANALYSIS_BUSY,
      retryAfterSeconds,
    },
    status: 429,
    retryAfterSeconds,
  };
}

/** Starts a run for a manager; the caller has checked admission and role. */
export function reserveAssessmentAnalysis(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  now: number,
  scope: AssessmentAnalysisScope
): { state: RoomServiceState; run: AssessmentAnalysisRun } {
  const run: AssessmentAnalysisRun = {
    requestId: crypto.randomUUID(),
    requesterId: accountOf(token),
    acceptance: scope.acceptance,
    scope,
    sources: {},
    leases: {},
    dispatched: 0,
    startedAt: now,
  };
  return { state: { ...state, assessmentAnalysis: run }, run };
}

function assessmentAnalysisScopeCurrent(
  state: RoomServiceState,
  run: AssessmentAnalysisRun | undefined,
  now: number,
  finished = false
): run is AssessmentAnalysisRun {
  if (
    state.ended ||
    !run?.scope ||
    run.invalidated ||
    (run.finishedAt !== undefined) !== finished ||
    (state.budget?.expiresAt !== undefined && now >= state.budget.expiresAt) ||
    now - run.startedAt >= ASSESSMENT_ANALYSIS_ADMISSION.ttlMs ||
    !run.acceptance ||
    currentMiraRoomAcceptance(state)?.revision !== run.acceptance
  )
    return false;
  const scope = assessmentAnalysisScope(state, run.acceptance);
  return (
    sameAssessmentAnalysisAttempt(run.scope, scope) &&
    run.scope.closed === scope.closed
  );
}

export function assessmentAnalysisToPrepare(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  requestId: string,
  now: number
) {
  const run = state.assessmentAnalysis;
  if (
    assessmentAnalysisScopeCurrent(state, run, now) &&
    run.requestId === requestId &&
    run.requesterId === accountOf(token) &&
    !run.prepared
  )
    return run;
}

/** Only a prepared run of the current attempt and consent can send or finish. */
export function assessmentAnalysisCurrent(
  state: RoomServiceState,
  meetingId: string | undefined,
  run: AssessmentAnalysisRun | undefined,
  requestId: string,
  accountId: string,
  now: number
): boolean {
  return (
    assessmentAnalysisScopeCurrent(state, run, now) &&
    run.requestId === requestId &&
    run.requesterId === accountId &&
    run.prepared === true &&
    miraRoomSourcesCurrent(state, meetingId, run.sources)
  );
}

/**
 * `dispatch` admits one provider request while the run is current and
 * records a lease; `check` answers whether the run is still current for a
 * held lease, which the Worker asks immediately before transport so a
 * withdrawal after admission stops the send; `release` ends the lease and
 * reports whether the run stayed current for the whole lease, settling any
 * opt-out that waited for it; `finish` ends the run, starts the cooldown and
 * reports whether the run was still current, which the Worker requires
 * before returning a report, and keeps that report for re-runs when it was.
 * Release and finish need only the requester, so a run always settles.
 */
export function applyAssessmentAnalysisFence(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: z.infer<typeof assessmentAnalysisFenceCommand>,
  manager: boolean,
  now: number
): Result {
  const accountId = accountOf(token);
  const stored = state.assessmentAnalysis;
  const run =
    stored?.requestId === input.requestId && stored.requesterId === accountId
      ? stored
      : undefined;
  if (input.action === 'activities.assessment.analysis.confirm') {
    const release = state.assessmentAnalysisRelease;
    return {
      state,
      body: {
        current:
          manager &&
          assessmentAnalysisScopeCurrent(state, run, now, true) &&
          run.prepared === true &&
          release?.requestId === input.requestId &&
          release.report !== undefined &&
          miraRoomSourcesCurrent(state, token.meetingId, run.sources),
      },
    };
  }
  const current =
    manager &&
    assessmentAnalysisCurrent(
      state,
      token.meetingId,
      run,
      input.requestId,
      accountId,
      now
    );
  if (input.action === 'activities.assessment.analysis.finish') {
    if (!run || run.finishedAt !== undefined)
      return { state, body: { current: false } };
    const finished = { ...run, leases: {}, finishedAt: now };
    const report = current ? keepableReport(input.report) : undefined;
    return {
      state: settleMiraRoomWithdrawals(
        {
          ...state,
          assessmentAnalysis: finished,
          ...(report !== undefined && run.scope
            ? {
                assessmentAnalysisRelease: {
                  ...run.scope,
                  sources: run.sources,
                  requestId: run.requestId,
                  responseKeys: run.responseKeys,
                  report,
                  releasedAt: now,
                },
              }
            : {}),
        },
        now
      ),
      body: { current },
    };
  }
  if (!run) return consentRequired(state);
  const leases = activeLeases(run, now);
  const held = leases[input.leaseId];
  const { [input.leaseId]: _ended, ...others } = leases;
  if (input.action === 'activities.assessment.analysis.check')
    return { state, body: { current: current && held !== undefined } };
  if (input.action === 'activities.assessment.analysis.release')
    return {
      state: settleMiraRoomWithdrawals(
        { ...state, assessmentAnalysis: { ...run, leases: others } },
        now
      ),
      body: { current: current && held !== undefined },
    };
  const { dispatches, concurrent } = ASSESSMENT_ANALYSIS_ADMISSION;
  if (
    !manager ||
    !current ||
    held !== undefined ||
    run.dispatched >= dispatches ||
    Object.keys(others).length >= concurrent
  )
    return consentRequired(state);
  return {
    state: {
      ...state,
      assessmentAnalysis: {
        ...run,
        leases: { ...others, [input.leaseId]: now },
        dispatched: run.dispatched + 1,
      },
    },
    // The caller bounds transport and observation to this lifetime.
    body: { ok: true, leaseId: input.leaseId, expiresInMs: DISPATCH_TTL_MS },
  };
}
