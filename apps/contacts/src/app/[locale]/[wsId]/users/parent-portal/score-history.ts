import type { ParentPortalReportScore } from './api';

const numeric = (score: string | null) =>
  score !== null && /^-?\d+(\.\d+)?$/.test(score) ? Number(score) : null;

type Report = Omit<ParentPortalReportScore, 'id'>;

/**
 * The same class's scored reports up to this one, oldest first, and the change
 * from the one before, as the parent app works them out. `shared` holds what
 * the family can read now; this report counts whether or not it is shared yet.
 */
export function scoreHistory(
  shared: readonly ParentPortalReportScore[],
  report: Report,
  releaseId: string | null
) {
  const scores = [
    ...shared.filter(
      (other) =>
        other.id !== releaseId &&
        other.className === report.className &&
        other.periodStart <= report.periodStart
    ),
    report,
  ]
    .flatMap((entry) => {
      const score = numeric(entry.score);
      return score === null ? [] : [{ report: entry, score }];
    })
    .sort((a, b) => a.report.periodStart.localeCompare(b.report.periodStart));
  const now = numeric(report.score);
  const before = scores
    .filter((entry) => entry.report.periodStart < report.periodStart)
    .at(-1);
  return {
    scores,
    change:
      now === null || !before
        ? null
        : {
            from: before.report,
            by: Math.round((now - before.score) * 10) / 10,
          },
  };
}
