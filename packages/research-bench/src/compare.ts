import {
  groupAllowlistByHost,
  policyAllowsModelHost,
  type ModelHost,
  type ProjectPolicy,
} from '@tuturuuu/research-core';
import { inHundred } from './metrics';
import type { BenchReport, ConfigResult } from './types';

export interface ComparisonRow {
  configId: string;
  modelId: string;
  status: ConfigResult['status'];
  score: number;
  /** "Right" as a whole number in 100. */
  right: number;
  /** "Sticks to its sources" as a whole number in 100. */
  sticksToSources: number;
  throughputPerHour: number;
  costUsd: number | null;
  inUse: boolean;
}

export interface ComparisonGroup {
  host: ModelHost;
  rows: ComparisonRow[];
}

/**
 * The model comparison, grouped by serving host with the host's real name.
 * Only models the project allows today, on their pinned host, appear; a
 * result for a model that has since left the allowlist is dropped.
 */
export function compareModels(
  report: Pick<BenchReport, 'results'>,
  policy: ProjectPolicy,
  inUse?: { modelId: string; hostId: string }
): ComparisonGroup[] {
  const groups: ComparisonGroup[] = [];
  for (const { host, models } of groupAllowlistByHost(policy)) {
    const allowed = new Set(models.map((entry) => entry.modelId));
    const rows = report.results
      .filter(
        (result) =>
          result.host.id === host.id &&
          result.host.kind === host.kind &&
          allowed.has(result.config.extract.modelId) &&
          policyAllowsModelHost(policy, result.config.extract.modelId, host.id)
      )
      .map((result) => ({
        configId: result.config.id,
        modelId: result.config.extract.modelId,
        status: result.status,
        score: result.metrics.score,
        right: inHundred(result.metrics.factAccuracy),
        sticksToSources: inHundred(result.metrics.groundedness),
        throughputPerHour: result.metrics.throughputPerHour,
        costUsd: result.cost.usd,
        inUse:
          inUse?.modelId === result.config.extract.modelId &&
          inUse.hostId === host.id,
      }))
      .sort((a, b) => b.score - a.score || a.modelId.localeCompare(b.modelId));
    if (rows.length > 0) groups.push({ host, rows });
  }
  return groups;
}

export interface QualitySummary {
  split: BenchReport['split'];
  configId: string;
  documents: number;
  score: number;
  right: number;
  sticksToSources: number;
  throughputPerHour: number;
  /** Change since the previous report for the same configuration, when one is given. */
  delta?: {
    score: number;
    right: number;
    sticksToSources: number;
    throughputPerHour: number;
  };
}

/** The three plain stats and the composite score for one configuration of a report. */
export function summarizeQuality(
  report: BenchReport,
  configId: string,
  previous?: BenchReport
): QualitySummary {
  const result = report.results.find((entry) => entry.config.id === configId);
  if (!result) throw new RangeError(`No result for ${configId}`);
  const summary: QualitySummary = {
    split: report.split,
    configId,
    documents: result.documents.filter((doc) => doc.outcome !== 'not-run')
      .length,
    score: result.metrics.score,
    right: inHundred(result.metrics.factAccuracy),
    sticksToSources: inHundred(result.metrics.groundedness),
    throughputPerHour: result.metrics.throughputPerHour,
  };
  const before =
    previous?.split === report.split
      ? previous.results.find((entry) => entry.config.id === configId)
      : undefined;
  if (before)
    summary.delta = {
      score: summary.score - before.metrics.score,
      right: summary.right - inHundred(before.metrics.factAccuracy),
      sticksToSources:
        summary.sticksToSources - inHundred(before.metrics.groundedness),
      throughputPerHour:
        summary.throughputPerHour - before.metrics.throughputPerHour,
    };
  return summary;
}
