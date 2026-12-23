import type { BenchmarkCorrection, BenchmarkFile, BenchmarkResult, BenchmarkTestSet } from './format';
import file from './results.json';

/** The runs shipped with this version of Lumen. A test checks the file, so nothing checks it again here. */
export const PUBLISHED = file as BenchmarkFile;

/**
 * How far the true share of right answers can reasonably be from the measured one: the Wilson interval at
 * 95%. Asking the same case again is not a new case, so only the number of cases counts.
 */
export function scoreRange({ right, cases, runs }: Pick<BenchmarkResult, 'right' | 'cases' | 'runs'>) {
  const z = 1.96, share = right / (cases * runs), square = z * z;
  const middle = (share + square / (2 * cases)) / (1 + square / cases);
  const half = z * Math.sqrt((share * (1 - share) + square / (4 * cases)) / cases) / (1 + square / cases);
  return { share, low: Math.max(0, Math.min(share, middle - half)), high: Math.min(1, Math.max(share, middle + half)) };
}

/** The same model run the same way on the same kind of computer. Its newest run stands for it. */
export const setupKey = ({ model, engine, settings, computer, skill, language }: BenchmarkResult) => JSON.stringify([
  model.id, model.compression, model.open, engine.name, settings.contextTokens, settings.maxOutputTokens, settings.reasoning, settings.temperature,
  computer && [computer.kind, computer.chip, computer.memoryGb], skill?.name ?? null, language,
]);

export interface BenchmarkEntry {
  result: BenchmarkResult;
  range: ReturnType<typeof scoreRange>;
  corrections: BenchmarkCorrection[];
  /** Runs of the same setup it replaced, newest first, withdrawn ones too. */
  earlier: BenchmarkResult[];
}

export interface BenchmarkGroup {
  /** Every score here reaches into the range of the best one, so the order says nothing. */
  tied: boolean;
  entries: BenchmarkEntry[];
}

const newest = (a: { date: string; id: string }, b: { date: string; id: string }) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
export const withdrawn = (file: BenchmarkFile, id: string) => file.corrections.some((item) => item.result === id && item.withdrawn);
export const correctionsOf = (file: BenchmarkFile, id: string) => file.corrections.filter((item) => item.result === id).sort((a, b) => a.date.localeCompare(b.date));

export const newestTestSet = (file: BenchmarkFile): BenchmarkTestSet | undefined =>
  [...file.testSets].filter((set) => file.results.some((item) => item.testSet === set.version && !withdrawn(file, item.id)))
    .sort((a, b) => newest({ ...a, id: a.version }, { ...b, id: b.version }))[0];

/**
 * The newest run of each setup, best first, in groups. Only runs of one test set and one language can be
 * compared. A group holds everything whose range meets the range of the group's best score, by name.
 */
export function compareResults(file: BenchmarkFile, { testSet, language, skill }: { testSet: string; language: BenchmarkResult['language']; skill?: boolean }): BenchmarkGroup[] {
  const setups = new Map<string, BenchmarkResult[]>();
  for (const item of [...file.results].sort(newest)) {
    if (item.testSet !== testSet || item.language !== language || (skill !== undefined && Boolean(item.skill) !== skill)) continue;
    const key = setupKey(item);
    setups.set(key, [...setups.get(key) ?? [], item]);
  }
  const left = [...setups.values()].flatMap((runs): BenchmarkEntry[] => {
    const result = runs.find((item) => !withdrawn(file, item.id));
    return result ? [{ result, range: scoreRange(result), corrections: correctionsOf(file, result.id), earlier: runs.filter((item) => item !== result) }] : [];
  }).sort((a, b) => b.range.share - a.range.share);
  const groups: BenchmarkGroup[] = [];
  while (left.length) {
    const best = left[0]!;
    const entries = left.filter((item) => item.range.high >= best.range.low);
    for (const item of entries) left.splice(left.indexOf(item), 1);
    groups.push({ tied: entries.length > 1, entries: entries.sort((a, b) => a.result.model.name.localeCompare(b.result.model.name) || a.result.id.localeCompare(b.result.id)) });
  }
  return groups;
}

export interface MeasuredModel {
  date: string;
  /** The computer it ran on, such as "Mac Studio". */
  on: string;
  computer: NonNullable<BenchmarkResult['computer']>;
  /** Right answers in English and Vietnamese together, then how many there were. */
  answers: readonly [number, number];
  vietnamese: readonly [number, number];
  firstWordSeconds?: number;
  memory?: { context: number; loadBytes: number; peakBytes: number };
}

/**
 * Our published figures for an open model, by any of the names it is downloaded under, so that suggestions
 * and the Benchmark page never disagree. Only its newest run without a skill counts, with both languages
 * from the same day, test set and setup. Undefined when there is none.
 */
export function measuredModel(ids: readonly string[], file: BenchmarkFile = PUBLISHED): MeasuredModel | undefined {
  const names = new Set(ids.map((id) => id.toLowerCase()));
  const runs = file.results.filter((item) => item.computer && !item.skill && names.has(item.model.id.toLowerCase()) && !withdrawn(file, item.id)).sort(newest);
  for (const vi of runs) {
    if (vi.language !== 'vi') continue;
    const en = runs.find((item) => item.language === 'en' && item.date === vi.date && item.testSet === vi.testSet && item.promptVersion === vi.promptVersion
      && setupKey({ ...item, language: 'vi' }) === setupKey(vi));
    if (!en?.computer) continue;
    const most = (a: number | null, b: number | null) => a === null || b === null ? undefined : Math.max(a, b);
    const firstWordSeconds = most(en.firstWordSeconds, vi.firstWordSeconds);
    const loadBytes = most(en.memory.loadBytes, vi.memory.loadBytes), peakBytes = most(en.memory.peakBytes, vi.memory.peakBytes);
    const context = en.settings.contextTokens;
    return {
      date: en.date, on: en.computer.kind, computer: en.computer,
      answers: [en.right + vi.right, (en.cases * en.runs) + (vi.cases * vi.runs)], vietnamese: [vi.right, vi.cases * vi.runs],
      ...(firstWordSeconds === undefined ? {} : { firstWordSeconds }),
      ...(context && loadBytes && peakBytes ? { memory: { context, loadBytes, peakBytes } } : {}),
    };
  }
}

/**
 * Whether an open model fits a computer, from the memory it took in our test. The limits are the ones Lumen
 * suggests models by: half the memory once loaded and 60% while it works leave room for other apps.
 * Undefined for a closed model, and when its memory was not measured. It says nothing about speed.
 */
export function fitsComputer({ memory }: Pick<BenchmarkResult, 'memory'>, computer: { memoryBytes: number; usableBytes: number } | undefined) {
  const load = memory.loadBytes ?? memory.peakBytes, peak = memory.peakBytes ?? memory.loadBytes;
  if (!computer || !load || !peak) return;
  if (peak > computer.usableBytes) return 'tooBig' as const;
  return load <= computer.memoryBytes / 2 && peak <= computer.memoryBytes * 0.6 ? 'fits' as const : 'tight' as const;
}
