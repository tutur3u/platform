import type { MiraRoomSources } from './room-mira-choices';
import type { RoomServiceState } from './room-service';

/**
 * Re-run limits for assessment analysis: a new report is released only when
 * the set of accounts it reads differs from the last released one by at
 * least `minChangedIdentities` accounts, or the assessment has closed since.
 * Otherwise the last report is returned again, so repeated runs cannot be
 * compared to learn one person's answer.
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
  identities: string[];
  report: unknown;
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

/**
 * The last released report when a new run would differ from it by fewer
 * than `minChangedIdentities` accounts and answers have not closed since.
 */
export function cachedAssessmentReport(
  state: RoomServiceState,
  scope: AssessmentAnalysisScope,
  sources: MiraRoomSources
) {
  const released = state.assessmentAnalysisRelease;
  if (
    !released ||
    released.attempt !== scope.attempt ||
    released.itemsKey !== scope.itemsKey ||
    released.acceptance !== scope.acceptance ||
    (scope.closed && !released.closed)
  )
    return undefined;
  const before = new Set(released.identities);
  const now = Object.keys(sources);
  const changed =
    now.filter((id) => !before.has(id)).length +
    [...before].filter((id) => !(id in sources)).length;
  return changed < ASSESSMENT_ANALYSIS_RELEASE.minChangedIdentities
    ? released.report
    : undefined;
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
