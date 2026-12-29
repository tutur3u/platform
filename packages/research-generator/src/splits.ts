import { sha256, type DatasetSplit } from '@tuturuuu/research-core';
import type { Random } from './random';
import type { GroundTruth, TruthCase } from './truth';

export const datasetSplits = [
  'train',
  'dev',
  'held-out',
] as const satisfies readonly DatasetSplit[];

/**
 * Each block of 20 cases holds 14 train, 3 dev and 3 held-out cases.
 * Splits are assigned per case, so every file rendered from one case shares a
 * split and no fact leaks across splits. The first three cases of a block hold
 * one of each split, so any dataset with at least three cases has all three.
 */
export function assignSplits(
  random: Random,
  caseCount: number
): DatasetSplit[] {
  const result: DatasetSplit[] = [];
  for (let block = 0; result.length < caseCount; block++) {
    const blockRandom = random.fork(`split-block-${block}`);
    const head = blockRandom.shuffle<DatasetSplit>([
      'train',
      'dev',
      'held-out',
    ]);
    const tail = blockRandom.shuffle<DatasetSplit>([
      ...Array<DatasetSplit>(13).fill('train'),
      'dev',
      'dev',
      'held-out',
      'held-out',
    ]);
    result.push(...head, ...tail);
  }
  return result.slice(0, caseCount);
}

export type DatasetPurpose = 'tuning' | 'evaluation';

export class HeldOutAccessError extends Error {
  // The required argument breaks callers in other packages on purpose.
  constructor(readonly purpose: DatasetPurpose) {
    super(
      'The held-out split is reserved for final evaluation and cannot be used for tuning'
    );
    this.name = 'HeldOutAccessError';
  }
}

export function assertSplitAccess(
  splits: readonly DatasetSplit[],
  purpose: DatasetPurpose
): void {
  if (purpose === 'tuning' && splits.includes('held-out'))
    throw new HeldOutAccessError('tuning');
}

export type TruthView = Pick<
  GroundTruth,
  | 'version'
  | 'scenario'
  | 'seed'
  | 'size'
  | 'cases'
  | 'entities'
  | 'facts'
  | 'edges'
  | 'documents'
  | 'mentions'
  | 'images'
>;

/** Restricts ground truth to the requested splits. Tuning callers can never receive held-out records. */
export function selectSplits(
  truth: TruthView,
  splits: readonly DatasetSplit[],
  purpose: DatasetPurpose
): TruthView {
  assertSplitAccess(splits, purpose);
  const caseIds = new Set(
    truth.cases
      .filter((entry) => splits.includes(entry.split))
      .map((entry) => entry.id)
  );
  const view: TruthView = {
    version: truth.version,
    scenario: truth.scenario,
    seed: truth.seed,
    size: truth.size,
    cases: truth.cases.filter((entry) => caseIds.has(entry.id)),
    entities: truth.entities.filter((entry) => caseIds.has(entry.caseId)),
    facts: truth.facts.filter((entry) => caseIds.has(entry.caseId)),
    edges: truth.edges.filter((entry) => caseIds.has(entry.caseId)),
    documents: truth.documents.filter((entry) => caseIds.has(entry.caseId)),
    mentions: [],
    images: [],
  };
  const paths = new Set(view.documents.map((entry) => entry.path));
  view.mentions = truth.mentions.filter((entry) =>
    paths.has(entry.documentPath)
  );
  view.images = truth.images.filter((entry) => paths.has(entry.documentPath));
  if (purpose === 'tuning') assertNoHeldOut(view);
  return view;
}

/** Defense in depth: fails if any record in a tuning view belongs to a held-out case. */
export function assertNoHeldOut(
  view: Pick<TruthView, 'cases' | 'documents'>
): void {
  if (
    view.cases.some((entry: TruthCase) => entry.split === 'held-out') ||
    view.documents.some((entry) => entry.split === 'held-out')
  )
    throw new HeldOutAccessError('tuning');
}

export function tuningView(truth: TruthView): TruthView {
  return selectSplits(truth, ['train', 'dev'], 'tuning');
}

/** Commitment over the held-out file hashes, so evaluation can prove the split is untouched. */
export async function heldOutCommitment(
  truth: Pick<TruthView, 'documents'>
): Promise<string> {
  const hashes = truth.documents
    .filter((entry) => entry.split === 'held-out')
    .map((entry) => `${entry.path}\u0000${entry.sha256}`)
    .sort();
  return sha256(hashes.join('\n'));
}
