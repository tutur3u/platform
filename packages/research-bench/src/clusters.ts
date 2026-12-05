import {
  focusFlag,
  HeldOutAccessError,
  parseFocus,
  type GenerateFocus,
} from '@tuturuuu/research-generator';
import type { BenchReport, ConfigResult, FactResult } from './types';

export const clusterDimensions = [
  'format',
  'language',
  'channel',
  'field',
  'noise',
] as const;
export type ClusterDimension = (typeof clusterDimensions)[number];

export interface ErrorCluster {
  id: string;
  dimension: ClusterDimension;
  value: string;
  /** Mistakes (wrong, missed or unsupported) in this cluster. */
  mistakes: number;
  /** Scored items in this cluster, mistakes included. */
  items: number;
  /** Share of all mistakes of the configuration. */
  share: number;
  /** Mistakes over items in this cluster. */
  errorRate: number;
  /** The most common wrong value, for example `amount` or `date`. */
  topField: string;
  /** The most common fact kind among the mistakes. */
  topFactKind?: string;
}

export type FixAction =
  | {
      kind: 'generate';
      scenario: string;
      size: number;
      seed: string;
      focus: GenerateFocus;
      /** Runs as is: `ttr research generate …`. */
      command: string;
    }
  | {
      kind: 'configure-model';
      purpose: 'ocr';
      command: string;
    };

export interface StruggleItem {
  cluster: ErrorCluster;
  action: FixAction;
}

/**
 * Error clusters steer tuning, so they come from the dev split only. A
 * held-out report yields its aggregate metrics and nothing that could steer
 * what gets generated or tuned next.
 */
export function assertTuningReport(report: Pick<BenchReport, 'split'>): void {
  if (report.split !== 'dev') throw new HeldOutAccessError();
}

function facetValues(
  result: FactResult,
  dimension: ClusterDimension
): string[] {
  switch (dimension) {
    case 'format':
      return [result.format];
    case 'language':
      return result.language === 'unknown' ? [] : [result.language];
    case 'channel':
      return result.channel === 'unknown' ? [] : [result.channel];
    case 'field':
      return [result.field];
    case 'noise':
      return [...new Set(result.noise.map((tag) => tag.replace(/-\d+$/, '')))];
  }
}

function mostCommon(
  values: readonly (string | undefined)[]
): string | undefined {
  const counts = new Map<string, number>();
  for (const value of values)
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  )[0]?.[0];
}

interface ClusterMembers {
  cluster: ErrorCluster;
  members: FactResult[];
}

function buildClusters(result: ConfigResult): ClusterMembers[] {
  const items = result.documents.flatMap((doc) => doc.facts);
  const mistakes = items.filter((item) => item.outcome !== 'right');
  const groups = new Map<
    string,
    {
      dimension: ClusterDimension;
      value: string;
      all: number;
      wrong: FactResult[];
    }
  >();
  for (const item of items)
    for (const dimension of clusterDimensions)
      for (const value of facetValues(item, dimension)) {
        if (dimension === 'field' && value === 'none') continue;
        const id = `${dimension}:${value}`;
        const group = groups.get(id) ?? { dimension, value, all: 0, wrong: [] };
        groups.set(id, group);
        group.all++;
        if (item.outcome !== 'right') group.wrong.push(item);
      }
  return [...groups.entries()]
    .filter(([, group]) => group.wrong.length > 0)
    .map(([id, group]) => ({
      members: group.wrong,
      cluster: {
        id,
        dimension: group.dimension,
        value: group.value,
        mistakes: group.wrong.length,
        items: group.all,
        share: group.wrong.length / mistakes.length,
        errorRate: group.wrong.length / group.all,
        topField:
          mostCommon(group.wrong.map((item) => item.field)) ?? 'missing',
        topFactKind: mostCommon(group.wrong.map((item) => item.factKind)),
      },
    }))
    .sort(
      (a, b) =>
        b.cluster.mistakes - a.cluster.mistakes ||
        b.cluster.errorRate - a.cluster.errorRate ||
        a.cluster.id.localeCompare(b.cluster.id)
    );
}

/** Error clusters by document type, language, channel, field and noise, largest first. */
export function errorClusters(
  report: Pick<BenchReport, 'split'>,
  result: ConfigResult
): ErrorCluster[] {
  assertTuningReport(report);
  return buildClusters(result).map(({ cluster }) => cluster);
}

const minimumDominance = 0.6;

function focusFor({ cluster, members }: ClusterMembers): GenerateFocus {
  const focus: Record<string, string[]> = {};
  const add = (key: keyof GenerateFocus, value: string | undefined) => {
    if (value) focus[key] = [value];
  };
  const dominant = (dimension: ClusterDimension) => {
    const values = members.flatMap((item) => facetValues(item, dimension));
    const top = mostCommon(values);
    const count = values.filter((value) => value === top).length;
    return top && count >= members.length * minimumDominance ? top : undefined;
  };
  if (cluster.dimension === 'format') add('formats', cluster.value);
  else add('formats', dominant('format'));
  if (cluster.dimension === 'noise') add('noise', cluster.value);
  else if (cluster.dimension === 'format') add('noise', dominant('noise'));
  if (cluster.dimension === 'language') add('languages', cluster.value);
  if (cluster.dimension === 'channel') add('channels', cluster.value);
  if (cluster.dimension === 'field' && cluster.topFactKind)
    add('factKinds', cluster.topFactKind);
  return parseFocus(focus as GenerateFocus);
}

const unreadableFields = new Set(['needs-model', 'unreadable']);

function jaccard(left: readonly FactResult[], right: readonly FactResult[]) {
  const a = new Set(left);
  let shared = 0;
  for (const item of right) if (a.has(item)) shared++;
  return shared / (a.size + right.length - shared);
}

export interface StruggleOptions {
  /** Items to return (default 3). */
  limit?: number;
  /** Files to generate per action (default 200). */
  size?: number;
}

/**
 * "Where it struggles": the largest distinct error clusters, each with the one
 * action that fixes it. Clusters that mostly repeat a chosen one are skipped.
 * Files that need a reading model point at the models config instead of
 * generation, because more examples cannot fix a missing model.
 */
export function whereItStruggles(
  report: Pick<BenchReport, 'split' | 'dataset'>,
  result: ConfigResult,
  options: StruggleOptions = {}
): StruggleItem[] {
  assertTuningReport(report);
  const limit = options.limit ?? 3;
  const size = options.size ?? 200;
  const chosen: ClusterMembers[] = [];
  for (const candidate of buildClusters(result)) {
    if (chosen.length >= limit) break;
    if (
      candidate.cluster.dimension === 'field' &&
      candidate.cluster.value === 'unsupported'
    )
      continue;
    if (
      chosen.some((entry) => jaccard(entry.members, candidate.members) >= 0.8)
    )
      continue;
    chosen.push(candidate);
  }
  return chosen.map((entry) => {
    const { cluster } = entry;
    if (unreadableFields.has(cluster.topField))
      return {
        cluster,
        action: {
          kind: 'configure-model',
          purpose: 'ocr',
          command: 'ttr research ingest <path> --models <models.json>',
        },
      };
    const focus = focusFor(entry);
    const seed = `${report.dataset.seed}-fix-${cluster.id}`
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .slice(0, 96);
    const scenario = report.dataset.scenario;
    return {
      cluster,
      action: {
        kind: 'generate',
        scenario,
        size,
        seed,
        focus,
        command: `ttr research generate --scenario ${scenario} --size ${size} --seed ${seed} --focus ${focusFlag(focus)}`,
      },
    };
  });
}
