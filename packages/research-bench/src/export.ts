import { objectRowsToSafeCsv } from '@tuturuuu/utils/csv-safe';
import { inHundred } from './metrics';
import type { BenchReport } from './types';

export const resultColumns = [
  'split',
  'config',
  'model',
  'host',
  'host_name',
  'host_kind',
  'status',
  'stop_reason',
  'score',
  'fact_accuracy',
  'fact_recall',
  'groundedness',
  'entity_f1',
  'link_f1',
  'throughput_per_hour',
  'documents',
  'model_calls',
  'cost_usd',
  'unpriced',
] as const;

export const factColumns = [
  'split',
  'config',
  'document',
  'outcome',
  'fact',
  'fact_kind',
  'field',
  'format',
  'language',
  'channel',
] as const;

function rate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** One row per configuration. Model and host names come from config files, so every cell goes through csv-safe. */
export function resultsCsv(report: BenchReport): string {
  return objectRowsToSafeCsv(
    report.results.map((result) => ({
      split: report.split,
      config: result.config.id,
      model: result.config.extract.modelId,
      host: result.host.id,
      host_name: result.host.displayName,
      host_kind: result.host.kind,
      status: result.status,
      stop_reason: result.stopReason ?? '',
      score: result.metrics.score,
      fact_accuracy: rate(result.metrics.factAccuracy),
      fact_recall: rate(result.metrics.factRecall),
      groundedness: rate(result.metrics.groundedness),
      entity_f1: rate(result.metrics.entityF1),
      link_f1: rate(result.metrics.linkF1),
      throughput_per_hour: result.metrics.throughputPerHour,
      documents: result.documents.filter((doc) => doc.outcome !== 'not-run')
        .length,
      model_calls: result.operations.modelExtractCalls,
      cost_usd: result.cost.usd ?? '',
      unpriced: result.cost.unpriced.join(' '),
    })),
    { columns: resultColumns }
  );
}

/** One row per scored truth item or unsupported prediction. */
export function factsCsv(report: BenchReport): string {
  return objectRowsToSafeCsv(
    report.results.flatMap((result) =>
      result.documents.flatMap((doc) =>
        doc.facts.map((fact) => ({
          split: report.split,
          config: result.config.id,
          document: fact.documentPath,
          outcome: fact.outcome,
          fact: fact.factId ?? '',
          fact_kind: fact.factKind ?? '',
          field: fact.field,
          format: fact.format,
          language: fact.language,
          channel: fact.channel,
        }))
      )
    ),
    { columns: factColumns }
  );
}

/** The JSON export: the full report plus headline numbers for each configuration. */
export function resultsJson(report: BenchReport): string {
  return `${JSON.stringify(
    {
      ...report,
      headline: report.results.map((result) => ({
        config: result.config.id,
        score: result.metrics.score,
        right: inHundred(result.metrics.factAccuracy),
        sticksToSources: inHundred(result.metrics.groundedness),
        throughputPerHour: result.metrics.throughputPerHour,
      })),
    },
    null,
    2
  )}\n`;
}

/** Validates a parsed results file before export. */
export function parseBenchReport(value: unknown): BenchReport {
  const report = value as BenchReport;
  if (
    !report ||
    typeof report !== 'object' ||
    typeof report.version !== 'string' ||
    (report.split !== 'dev' && report.split !== 'held-out') ||
    !Array.isArray(report.results) ||
    report.results.some(
      (result) =>
        !result?.config?.extract ||
        !result.host ||
        !result.metrics ||
        !Array.isArray(result.documents)
    )
  )
    throw new TypeError('Not a Research bench report');
  return report;
}
