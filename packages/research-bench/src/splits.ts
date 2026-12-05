import type { DatasetSplit } from '@tuturuuu/research-core';
import {
  assertNoHeldOut,
  HeldOutAccessError,
  selectSplits,
  type TruthView,
} from '@tuturuuu/research-generator';
import type { BenchSplit } from './types';

const benchSplits: readonly BenchSplit[] = ['dev', 'held-out'];

export function parseBenchSplit(value: string): BenchSplit {
  if (!benchSplits.includes(value as BenchSplit))
    throw new RangeError('--split must be dev or held-out');
  return value as BenchSplit;
}

/**
 * Restricts truth to one bench split. Dev is a tuning split, so it goes
 * through the tuning purpose and can never carry held-out records; held-out
 * is evaluation-only.
 */
export function benchTruth(truth: TruthView, split: BenchSplit): TruthView {
  return split === 'dev'
    ? selectSplits(truth, ['dev'], 'tuning')
    : selectSplits(truth, ['held-out'], 'evaluation');
}

/** Refuses a truth view that holds any split other than the one being benched. */
export function assertBenchTruth(truth: TruthView, split: BenchSplit): void {
  const foreign = (entry: { split: DatasetSplit }) => entry.split !== split;
  if (truth.cases.some(foreign) || truth.documents.some(foreign)) {
    if (split === 'dev') assertNoHeldOut(truth);
    throw new RangeError(`Bench truth must contain only the ${split} split`);
  }
  if (split === 'dev') assertNoHeldOut(truth);
}

export { HeldOutAccessError };
