import {
  policyAllowsModelHost,
  type GoldLabel,
  type ProjectPolicy,
} from '@tuturuuu/research-core';
import { goldAgreement, type AgreementResult } from './agreement';
import { whereItStruggles, type FixAction } from './clusters';
import {
  compareModels,
  summarizeQuality,
  type ComparisonGroup,
} from './compare';
import type { BenchModel, BenchReport, ConfigResult } from './types';

export interface QualityStat {
  key: 'right' | 'sticksToSources' | 'speed';
  value: number;
  unit: 'in-100' | 'files-per-hour';
  /** Change since the previous held-out report; `good` says whether the change is an improvement. */
  delta?: { value: number; good: boolean };
}

export interface StruggleView {
  id: string;
  /** Message key for the plain-language title, for example `format.png-scan`. */
  titleKey: string;
  /** Message key for what goes wrong, for example `field.amount`. */
  detailKey: string;
  /** Share of all mistakes, 0–100. */
  share: number;
  tone: 'red' | 'orange' | 'yellow';
  action: FixAction;
}

export interface TechnicalModelView {
  configId: string;
  modelId: string;
  hostName: string;
  factAccuracy: number;
  factRecall: number;
  groundedness: number;
  entityF1: number;
  linkF1: number;
  modelCalls: number;
  costUsd: number | null;
  stopReason?: string;
}

export interface TechnicalView {
  models: TechnicalModelView[];
  agreement: AgreementResult | null;
}

export type QualityView =
  | { state: 'empty' }
  | {
      state: 'ready';
      /** A stopped run shows partial numbers and says so. */
      partial: boolean;
      score: number;
      documents: number;
      stats: QualityStat[];
      struggles: StruggleView[];
      comparison: ComparisonGroup[];
      /** Staff only: F1, kappa, calls and cost. Null for everyone else. */
      technical: TechnicalView | null;
    };

export interface QualityViewInput {
  policy: ProjectPolicy;
  /** The configuration in use, pinned to its host. */
  inUse: BenchModel;
  /** Latest held-out report: the headline numbers. */
  evaluation?: BenchReport;
  /** Previous held-out report, for the week-over-week deltas. */
  previous?: BenchReport;
  /** Latest dev report: the only source of "Where it struggles". */
  tuning?: BenchReport;
  gold?: readonly GoldLabel[];
  staff: boolean;
}

const tones: StruggleView['tone'][] = ['red', 'orange', 'yellow'];

function resultFor(
  report: BenchReport | undefined,
  model: BenchModel
): ConfigResult | undefined {
  return report?.results.find(
    (result) =>
      result.config.extract.modelId === model.modelId &&
      result.config.extract.hostId === model.hostId
  );
}

/**
 * The Quality screen's data, built from bench reports alone. Headline stats
 * come from held-out; struggles come from dev, so nothing on this screen
 * that leads to tuning is derived from held-out data.
 */
export function qualityView(input: QualityViewInput): QualityView {
  const current = resultFor(input.evaluation, input.inUse);
  if (!input.evaluation || !current) return { state: 'empty' };
  const previous = resultFor(input.previous, input.inUse);
  const summary = summarizeQuality(
    input.evaluation,
    current.config.id,
    previous && input.previous?.split === input.evaluation.split
      ? {
          ...input.previous,
          results: [{ ...previous, config: current.config }],
        }
      : undefined
  );
  const stats: QualityStat[] = [
    {
      key: 'right',
      value: summary.right,
      unit: 'in-100',
      ...(summary.delta
        ? {
            delta: {
              value: summary.delta.right,
              good: summary.delta.right >= 0,
            },
          }
        : {}),
    },
    {
      key: 'sticksToSources',
      value: summary.sticksToSources,
      unit: 'in-100',
      ...(summary.delta
        ? {
            delta: {
              value: summary.delta.sticksToSources,
              good: summary.delta.sticksToSources >= 0,
            },
          }
        : {}),
    },
    {
      key: 'speed',
      value: summary.throughputPerHour,
      unit: 'files-per-hour',
      ...(summary.delta
        ? {
            delta: {
              value: summary.delta.throughputPerHour,
              good: summary.delta.throughputPerHour >= 0,
            },
          }
        : {}),
    },
  ];
  const tuningResult =
    input.tuning?.split === 'dev'
      ? resultFor(input.tuning, input.inUse)
      : undefined;
  const struggles =
    input.tuning && tuningResult
      ? whereItStruggles(input.tuning, tuningResult).map(
          ({ cluster, action }, rank) => ({
            id: cluster.id,
            titleKey: `${cluster.dimension}.${cluster.value}`,
            detailKey: `field.${cluster.topField}`,
            share: Math.round(cluster.share * 100),
            tone: tones[rank] ?? 'yellow',
            action,
          })
        )
      : [];
  return {
    state: 'ready',
    partial: current.status === 'stopped',
    score: summary.score,
    documents: summary.documents,
    stats,
    struggles,
    comparison: compareModels(input.evaluation, input.policy, input.inUse),
    technical: input.staff
      ? {
          models: input.evaluation.results
            .filter((result) =>
              policyAllowsModelHost(
                input.policy,
                result.config.extract.modelId,
                result.host.id
              )
            )
            .map((result) => ({
              configId: result.config.id,
              modelId: result.config.extract.modelId,
              hostName: result.host.displayName,
              factAccuracy: result.metrics.factAccuracy,
              factRecall: result.metrics.factRecall,
              groundedness: result.metrics.groundedness,
              entityF1: result.metrics.entityF1,
              linkF1: result.metrics.linkF1,
              modelCalls: result.operations.modelExtractCalls,
              costUsd: result.cost.usd,
              ...(result.stopReason ? { stopReason: result.stopReason } : {}),
            })),
          agreement: input.gold?.length ? goldAgreement(input.gold) : null,
        }
      : null,
  };
}
