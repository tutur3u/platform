export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};
export const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** How far values usually are from their middle, whatever a few of them do. */
export function spread(values: readonly number[], center = median(values)) {
  return median(values.map((value) => Math.abs(value - center))) * 1.4826 || mean(values.map((value) => Math.abs(value - center))) * 1.2533;
}

const logs = [0, 0];
function logFactorial(n: number) {
  for (let at = logs.length; at <= n; at += 1) logs.push(logs[at - 1]! + Math.log(at));
  return logs[n]!;
}
const logChoose = (n: number, k: number) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);

/** The chance of at least `k` of `n` where each has the chance `p`. */
export function atLeast(n: number, k: number, p: number) {
  if (p >= 1) return 1;
  if (p <= 0) return k ? 0 : 1;
  let sum = 0;
  for (let at = k; at <= n; at += 1) sum += Math.exp(logChoose(n, at) + at * Math.log(p) + (n - at) * Math.log(1 - p));
  return Math.min(1, sum);
}

/** The chance of at least `k` marked ones among `n` drawn from `all`, of which `marked` are marked. */
export function drawn(all: number, marked: number, n: number, k: number) {
  let sum = 0;
  for (let at = k; at <= Math.min(n, marked); at += 1) if (n - at <= all - marked) sum += Math.exp(logChoose(marked, at) + logChoose(all - marked, n - at) - logChoose(all, n));
  return Math.min(1, sum);
}

/** Where a series moves to another level and stays there, or nothing when it only grows, falls or swings. */
export function step(values: readonly number[], least = 3) {
  const n = values.length;
  if (n < 8) return null;
  let best: { at: number; error: number } | null = null;
  const center = mean(values);
  const total = values.reduce((sum, value) => sum + (value - center) ** 2, 0);
  // What two levels explain follows from the sum of one side alone, so each place needs one addition.
  let left = 0;
  for (let at = 1; at <= n - least; at += 1) {
    left += values[at - 1]! - center;
    if (at < least) continue;
    const error = Math.max(0, total - left ** 2 / at - left ** 2 / (n - at));
    if (!best || error < best.error) best = { at, error };
  }
  const { at, error } = best!;
  const [before, after] = [mean(values.slice(0, at)), mean(values.slice(at))];
  const range = Math.max(...values) - Math.min(...values);
  const noise = Math.max(Math.sqrt(error / (n - 2)), range / 1_000);
  const middle = (n - 1) / 2;
  const slope = values.reduce((sum, value, x) => sum + (x - middle) * value, 0) / ((n ** 3 - n) / 12);
  const line = values.reduce((sum, value, x) => sum + (value - center - slope * (x - middle)) ** 2, 0);
  if (range === 0 || error > line * 0.7 || Math.abs(after - before) < noise * 2) return null;
  const strength = Math.abs(after - before) / (noise * Math.sqrt(1 / at + 1 / (n - at)));
  return { at, before, after, score: Math.min(20, strength ** 2 / 2 - Math.log(n)) };
}
