import type { DocumentResult, QualityMetrics, Tally } from './types';

/**
 * Weights of the "How good is Lumen" composite. They sum to 1, so the score
 * is a weighted mean of five rates scaled to 0–100. Accuracy dominates
 * because a wrong fact costs a reviewer the most; groundedness and recall
 * follow; entity and link F1 complete the graph view. Speed and cost are
 * reported beside the score, never inside it.
 */
export const qualityWeights = {
  factAccuracy: 0.4,
  groundedness: 0.2,
  factRecall: 0.2,
  entityF1: 0.1,
  linkF1: 0.1,
} as const;

export function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

export function f1(tally: Tally): number {
  const precision = ratio(
    tally.truePositive,
    tally.truePositive + tally.falsePositive
  );
  const recall = ratio(
    tally.truePositive,
    tally.truePositive + tally.falseNegative
  );
  return precision + recall > 0
    ? (2 * precision * recall) / (precision + recall)
    : 0;
}

export function sumTallies(tallies: readonly Tally[]): Tally {
  return tallies.reduce<Tally>(
    (total, tally) => ({
      truePositive: total.truePositive + tally.truePositive,
      falsePositive: total.falsePositive + tally.falsePositive,
      falseNegative: total.falseNegative + tally.falseNegative,
    }),
    { truePositive: 0, falsePositive: 0, falseNegative: 0 }
  );
}

/** score = round(100 × Σ weightᵢ × rateᵢ), every rate in [0, 1]. */
export function qualityScore(
  rates: Pick<QualityMetrics, keyof typeof qualityWeights>
): number {
  let total = 0;
  for (const [key, weight] of Object.entries(qualityWeights)) {
    const value = rates[key as keyof typeof qualityWeights];
    total += weight * Math.min(1, Math.max(0, value));
  }
  return Math.round(total * 100);
}

export function aggregateMetrics(
  documents: readonly DocumentResult[],
  elapsedMs: number
): QualityMetrics {
  const run = documents.filter((doc) => doc.outcome !== 'not-run');
  const predicted = run.reduce((sum, doc) => sum + doc.predictedFacts, 0);
  const right = run.reduce((sum, doc) => sum + doc.predictedRight, 0);
  const candidates = run.reduce((sum, doc) => sum + doc.candidates, 0);
  const supported = run.reduce((sum, doc) => sum + doc.supported, 0);
  const truthFacts = run.flatMap((doc) =>
    doc.facts.filter((fact) => fact.outcome !== 'unsupported')
  );
  const recovered = truthFacts.filter((fact) => fact.outcome === 'right');
  const rates = {
    factAccuracy: ratio(right, predicted),
    factRecall: ratio(recovered.length, truthFacts.length),
    groundedness: ratio(supported, candidates),
    entityF1: f1(sumTallies(run.map((doc) => doc.entities))),
    linkF1: f1(sumTallies(run.map((doc) => doc.links))),
  };
  return {
    ...rates,
    throughputPerHour:
      elapsedMs > 0 ? Math.round((run.length * 3_600_000) / elapsedMs) : 0,
    score: qualityScore(rates),
  };
}

/** "83 in 100": a rate as a whole number out of 100. */
export function inHundred(rate: number): number {
  return Math.round(Math.min(1, Math.max(0, rate)) * 100);
}
