import {
  currentMiraRoomOnRevision,
  type MiraRoomSources,
  miraRoomSourcesCurrent,
} from './room-mira-choices';
import type { RoomServiceState } from './room-service';

/**
 * A fresh report is allowed once at least `minChangedIdentities` accounts
 * have joined or left the read set, or on the first report while closed.
 * Below that threshold the room can reuse an eligible report, or refresh after
 * edits when all released slots, contributors, and consent still match.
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
 * Its `closed` flag records whether any report in its scope was released
 * while the assessment was closed.
 */
export type AssessmentAnalysisRelease = AssessmentAnalysisScope & {
  sources: MiraRoomSources;
  requestId?: string;
  responseKeys?: (number | string)[];
  /** Room-only (item, participant) pairs, stable across edits. */
  responseSlots?: string[];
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

/**
 * Whether the last released report can be returned again, or a new run may
 * start. A withdrawn report retains its contributors and response slots as
 * the baseline. Below the release threshold, consent changes take priority.
 * Changes to the contributor set or loss of a released slot require more
 * answers. Edits can start a fresh run when those slots are all still read.
 */
export function assessmentReportReuse(
  state: RoomServiceState,
  scope: AssessmentAnalysisScope,
  read: {
    sources: MiraRoomSources;
    responseKeys: readonly (number | string)[];
    responseSlots: readonly string[];
  },
  meetingId: string | undefined
): {
  state: RoomServiceState;
  decision: 'fresh' | 'consent' | 'needs_more_answers' | 'reuse';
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
  // A contributor whose current on is no longer the one the report read
  // turned Mira off or chose again; one who only stopped answering did not.
  const withdrawn = before.some(
    (id) =>
      currentMiraRoomOnRevision(state, meetingId, id) !== released.sources[id]
  );
  const left = before.filter((id) => !Object.hasOwn(read.sources, id)).length;
  const keys = new Set(read.responseKeys);
  const allRevisionsRead =
    !!released.responseKeys?.length &&
    released.responseKeys.every((key) => keys.has(key));
  const invalid = withdrawn || left > 0 || !allRevisionsRead;
  if (invalid && released.report !== undefined) {
    state = {
      ...state,
      assessmentAnalysisRelease: { ...released, report: undefined },
    };
  }
  const changed =
    Object.keys(read.sources).filter(
      (id) => !Object.hasOwn(released.sources, id)
    ).length + left;
  if (
    changed >= ASSESSMENT_ANALYSIS_RELEASE.minChangedIdentities ||
    (scope.closed && !released.closed)
  )
    return { state, decision: 'fresh' };
  if (!invalid && released.report !== undefined)
    return { state, decision: 'reuse', report: released.report };
  if (withdrawn) return { state, decision: 'consent' };
  if (changed > 0) return { state, decision: 'needs_more_answers' };

  // Reports with only revision keys can prove the slots are still selected
  // as long as those exact revisions are still read.
  const slots = new Set(read.responseSlots);
  const allSlotsRead = released.responseSlots?.length
    ? released.responseSlots.every((slot) => slots.has(slot))
    : allRevisionsRead;
  return { state, decision: allSlotsRead ? 'fresh' : 'needs_more_answers' };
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
