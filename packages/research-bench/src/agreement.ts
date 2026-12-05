import {
  goldOverlap,
  type GoldLabel,
  type ReviewDecision,
  type ReviewSubmission,
  type Store,
} from '@tuturuuu/research-core';
import { normalizeText } from './normalize';
import { ratio } from './metrics';

/** The category a reviewer chose; a correction counts with its normalized value. */
export function decisionCategory(decision: ReviewDecision): string {
  return decision.status === 'corrected'
    ? `corrected:${normalizeText(decision.correctedValue)}`
    : decision.status;
}

/**
 * Records one review answer. research-core stores the review and its gold
 * label atomically, so every answer becomes gold with model and prompt
 * provenance from the reviewed fact or edge.
 */
export function recordReviewAnswer(
  store: Pick<Store, 'saveReview'>,
  answer: ReviewSubmission
): Promise<GoldLabel> {
  return store.saveReview(answer);
}

export interface AgreementResult {
  /** Items with answers from two or more reviewers. */
  overlapItems: number;
  /** Cohen's kappa for the reviewer pair with the most shared items, or null under two shared items. */
  cohen: {
    kappa: number;
    reviewers: [string, string];
    items: number;
  } | null;
  /** Fleiss' kappa over every overlapping item (raters per item may differ), or null without overlap. */
  fleiss: number | null;
  /** Share of overlapping items where every reviewer chose the same category. */
  observedAgreement: number;
}

function kappa(observed: number, expected: number): number {
  if (expected >= 1) return observed >= 1 ? 1 : 0;
  return (observed - expected) / (1 - expected);
}

export function cohenKappa(
  pairs: readonly (readonly [string, string])[]
): number {
  const total = pairs.length;
  if (total === 0) return 0;
  const left = new Map<string, number>();
  const right = new Map<string, number>();
  let agree = 0;
  for (const [a, b] of pairs) {
    if (a === b) agree++;
    left.set(a, (left.get(a) ?? 0) + 1);
    right.set(b, (right.get(b) ?? 0) + 1);
  }
  let expected = 0;
  for (const [category, count] of left)
    expected += (count / total) * ((right.get(category) ?? 0) / total);
  return kappa(agree / total, expected);
}

/** Fleiss' kappa generalized to a varying number of raters per item (each item needs two or more). */
export function fleissKappa(items: readonly (readonly string[])[]): number {
  const rated = items.filter((item) => item.length >= 2);
  if (rated.length === 0) return 0;
  const totals = new Map<string, number>();
  let ratings = 0;
  let observed = 0;
  for (const item of rated) {
    const counts = new Map<string, number>();
    for (const category of item) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
      totals.set(category, (totals.get(category) ?? 0) + 1);
    }
    ratings += item.length;
    let pairs = 0;
    for (const count of counts.values()) pairs += count * (count - 1);
    observed += pairs / (item.length * (item.length - 1));
  }
  let expected = 0;
  for (const count of totals.values()) expected += (count / ratings) ** 2;
  return kappa(observed / rated.length, expected);
}

/** Inter-annotator agreement from gold labels, using research-core's overlap (latest answer per reviewer). */
export function goldAgreement(labels: readonly GoldLabel[]): AgreementResult {
  const overlap = [...goldOverlap(labels).values()];
  const items = overlap.map((group) =>
    group.map((label) => decisionCategory(label.decision))
  );
  const pairCounts = new Map<string, number>();
  for (const group of overlap) {
    const reviewers = group.map((label) => label.reviewerId).sort();
    for (let i = 0; i < reviewers.length; i++)
      for (let j = i + 1; j < reviewers.length; j++) {
        const key = JSON.stringify([reviewers[i], reviewers[j]]);
        pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
      }
  }
  const [bestKey, bestCount] = [...pairCounts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  )[0] ?? ['', 0];
  let cohen: AgreementResult['cohen'] = null;
  if (bestCount >= 2) {
    const reviewers = JSON.parse(bestKey) as [string, string];
    const pairs: [string, string][] = [];
    for (const group of overlap) {
      const a = group.find((label) => label.reviewerId === reviewers[0]);
      const b = group.find((label) => label.reviewerId === reviewers[1]);
      if (a && b)
        pairs.push([
          decisionCategory(a.decision),
          decisionCategory(b.decision),
        ]);
    }
    cohen = { kappa: cohenKappa(pairs), reviewers, items: pairs.length };
  }
  return {
    overlapItems: overlap.length,
    cohen,
    fleiss: items.length > 0 ? fleissKappa(items) : null,
    observedAgreement: ratio(
      items.filter((item) => new Set(item).size === 1).length,
      items.length
    ),
  };
}

/**
 * Human-checked accuracy: each reviewed fact or edge takes its reviewers'
 * majority answer (ties count as not settled). `correct` is right; `wrong`
 * and `corrected` are wrong; `unsure` is not settled.
 */
export function goldAccuracy(labels: readonly GoldLabel[]): {
  settled: number;
  right: number;
  accuracy: number;
} {
  const latest = new Map<string, Map<string, GoldLabel>>();
  for (const label of labels) {
    const key = JSON.stringify([label.target.kind, label.target.id]);
    const reviewers = latest.get(key) ?? new Map<string, GoldLabel>();
    latest.set(key, reviewers);
    const previous = reviewers.get(label.reviewerId);
    if (
      !previous ||
      previous.createdAt < label.createdAt ||
      (previous.createdAt === label.createdAt && previous.id < label.id)
    )
      reviewers.set(label.reviewerId, label);
  }
  let settled = 0;
  let right = 0;
  for (const reviewers of latest.values()) {
    let yes = 0;
    let no = 0;
    for (const label of reviewers.values()) {
      if (label.decision.status === 'correct') yes++;
      else if (label.decision.status !== 'unsure') no++;
    }
    if (yes === no) continue;
    settled++;
    if (yes > no) right++;
  }
  return { settled, right, accuracy: ratio(right, settled) };
}
