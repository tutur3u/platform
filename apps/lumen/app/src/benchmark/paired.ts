/** One digit a question, in the same order for every model: how often it was answered right. */
export type Marks = string;

/**
 * How often chance alone would tell two models at least this far apart if they were equally good. Both
 * answered the same questions, so only those they did not do equally well on count, and each of them is as
 * likely to favour one model as the other. With every question asked once this is McNemar's exact test.
 */
export function chanceOf(a: Marks, b: Marks): number {
  if (a.length !== b.length) throw new Error('Two models are only compared on the same questions');
  const gaps = [...a].map((digit, at) => Number(digit) - Number(b[at])).filter(Boolean), all = gaps.reduce((sum, gap) => sum + Math.abs(gap), 0);
  const seen = Math.abs(gaps.reduce((sum, gap) => sum + gap, 0));
  // How likely each sum of the gaps in favour of one model is, one question after another.
  let odds = new Float64Array(all + 1);
  odds[0] = 1;
  for (const gap of gaps) {
    const next = odds.map((chance) => chance / 2);
    for (let sum = Math.abs(gap); sum <= all; sum += 1) next[sum]! += odds[sum - Math.abs(gap)]! / 2;
    odds = next;
  }
  return Math.min(1, odds.reduce((sum, chance, won) => Math.abs(2 * won - all) >= seen ? sum + chance : sum, 0));
}

const LIMIT = 0.05;
const pairOf = (a: string, b: string) => a < b ? `${a}\n${b}` : `${b}\n${a}`;

/**
 * Which pairs of models are clearly apart. With many pairs, some look apart by chance, so Holm's correction
 * counts all of them. The best model is known only from its score, so its pairs alone would be too few to count.
 * A model without marks is never clearly apart from another.
 */
export function clearlyApart(models: readonly { id: string; marks: Marks | undefined }[]): (a: string, b: string) => boolean {
  const pairs = models.flatMap((one, at) => models.slice(at + 1).map((two) => ({ pair: pairOf(one.id, two.id), chance: one.marks && two.marks ? chanceOf(one.marks, two.marks) : 1 }))).sort((a, b) => a.chance - b.chance);
  const end = pairs.findIndex(({ chance }, at) => chance * (pairs.length - at) > LIMIT);
  const clear = new Set(pairs.slice(0, end < 0 ? pairs.length : end).map(({ pair }) => pair));
  return (a, b) => clear.has(pairOf(a, b));
}
