import {
  type MiraRoomSources,
  miraRoomSourcesCurrent,
} from './room-mira-choices';
import type { RoomServiceState } from './room-service';

/**
 * Re-run limits for assessment analysis: a new report is released only when
 * the set of accounts it reads differs from the last released one by at
 * least `minChangedIdentities` accounts, or the assessment has closed since.
 * Below that threshold only a still-eligible report can be reused.
 */
export const ASSESSMENT_ANALYSIS_RELEASE = {
  minChangedIdentities: 5,
  maxReportChars: 64_000,
} as const;

/**
 * What one analysis read covers: the assessment attempt, its questions, the
 * room acceptance and whether answers were final. A report applies only to
 * the same attempt, questions and acceptance.
 */
export type AssessmentAnalysisScope = {
  attempt: string | null;
  itemsKey: string;
  acceptance: number;
  closed: boolean;
};

/**
 * The last released report, held in room state only. It is dropped with the
 * room's activities when the meeting ends (`ENDED_ROOM_TOOLS`) and when a
 * restore resets the room, and it is replaced by the next released report.
 */
export type AssessmentAnalysisRelease = AssessmentAnalysisScope & {
  sources: MiraRoomSources;
  requestId?: string;
  responseKeys?: (number | string)[];
  report?: unknown;
  releasedAt: number;
};

declare module './room' {
  interface MeetRoomSnapshot {
    assessmentAnalysisRelease?: AssessmentAnalysisRelease;
  }
}

export function assessmentAnalysisScope(
  state: RoomServiceState,
  acceptance: number
): AssessmentAnalysisScope {
  const assessment = state.liveActivities?.assessment;
  return {
    attempt: assessment?.attempt ?? null,
    itemsKey: JSON.stringify(
      (assessment?.items ?? []).map(({ id, kind, prompt, options, answer }) => [
        id,
        kind,
        prompt,
        options ?? null,
        answer ?? null,
      ])
    ),
    acceptance,
    closed: assessment?.status === 'closed',
  };
}

export function sameAssessmentAnalysisAttempt(
  before: AssessmentAnalysisScope,
  now: AssessmentAnalysisScope
) {
  return (
    before.attempt === now.attempt &&
    before.itemsKey === now.itemsKey &&
    before.acceptance === now.acceptance
  );
}

export function invalidateRevokedAssessmentReport(
  state: RoomServiceState,
  meetingId: string | undefined
): RoomServiceState {
  const released = state.assessmentAnalysisRelease;
  if (
    released?.report === undefined ||
    miraRoomSourcesCurrent(state, meetingId, released.sources)
  )
    return state;
  return {
    ...state,
    assessmentAnalysisRelease: { ...released, report: undefined },
  };
}

/** A withdrawn report leaves its contributor set as the differencing baseline. */
export function assessmentReportReuse(
  state: RoomServiceState,
  scope: AssessmentAnalysisScope,
  sources: MiraRoomSources
): {
  state: RoomServiceState;
  decision: 'fresh' | 'withheld' | 'reuse';
  report?: unknown;
} {
  const released = state.assessmentAnalysisRelease;
  if (!released) return { state, decision: 'fresh' };
  if (!sameAssessmentAnalysisAttempt(released, scope) || !released.sources) {
    return {
      state: { ...state, assessmentAnalysisRelease: undefined },
      decision: 'fresh',
    };
  }
  const before = Object.keys(released.sources);
  const invalid =
    !released.responseKeys?.length ||
    before.some((id) => sources[id] !== released.sources[id]);
  if (invalid && released.report !== undefined) {
    state = {
      ...state,
      assessmentAnalysisRelease: { ...released, report: undefined },
    };
  }
  const changed =
    Object.keys(sources).filter((id) => !Object.hasOwn(released.sources, id))
      .length + before.filter((id) => !Object.hasOwn(sources, id)).length;
  if (
    changed >= ASSESSMENT_ANALYSIS_RELEASE.minChangedIdentities ||
    (scope.closed && !released.closed)
  )
    return { state, decision: 'fresh' };
  return invalid || released.report === undefined
    ? { state, decision: 'withheld' }
    : { state, decision: 'reuse', report: released.report };
}

/** A report small enough to keep, as JSON; anything else is not kept. */
export function keepableReport(report: unknown) {
  if (report === undefined) return undefined;
  try {
    const text = JSON.stringify(report);
    return text.length <= ASSESSMENT_ANALYSIS_RELEASE.maxReportChars
      ? (JSON.parse(text) as unknown)
      : undefined;
  } catch {
    return undefined;
  }
}
