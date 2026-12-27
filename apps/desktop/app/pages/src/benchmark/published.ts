import type { BenchmarkCorrection, BenchmarkFile, BenchmarkResult, BenchmarkTestSet } from './format';
import { marksOf } from './marks';
import { clearlyApart } from './paired';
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
  /** The same model with other levels of reasoning, from the least to the most. They take no part in the comparison. */
  levels: BenchmarkResult[];
}

/** Models that ran with the same kind of setting, best first. Two lists are never ranked against each other. */
export interface BenchmarkList {
  /** Whether these models reasoned before they answered. One that was left to decide for itself counts as reasoning. */
  reasoned: boolean;
  entries: BenchmarkEntry[];
  /** How many at the top are too close to call: down to the last one that is not clearly apart from the best. 0 when the best stands alone. */
  close: number;
}

const LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const levelOf = ({ settings }: BenchmarkResult) => LEVELS.indexOf(settings.reasoning ?? '');
/** How far a level is from medium, the lower one first of two as far. One without a known name comes last. */
const fromMedium = (level: number) => level < 0 ? Infinity : Math.abs(level - 2) + (level > 2 ? 0.5 : 0);

/**
 * Each model that reasons counts with one level, so that nobody can choose the better score: medium where there
 * is a run with it, otherwise the nearest one. The scores are never looked at.
 */
function oneLevel(entries: readonly BenchmarkEntry[]): BenchmarkEntry[] {
  // Without the settings, as a model may get more room for its answers or its context at a higher level.
  const modelOf = ({ result: { model, engine, computer, skill } }: BenchmarkEntry) => JSON.stringify([model.id, model.compression, model.open, engine.name, computer && [computer.kind, computer.chip, computer.memoryGb], skill?.name ?? null]);
  const far = ({ result }: BenchmarkEntry) => fromMedium(levelOf(result));
  return entries.flatMap((entry) => {
    const same = entries.filter((other) => modelOf(other) === modelOf(entry)), least = Math.min(...same.map(far));
    return far(entry) > least ? [] : [{ ...entry, levels: same.filter((other) => far(other) > least).map(({ result }) => result).sort((a, b) => levelOf(a) - levelOf(b)) }];
  });
}

const newest = (a: { date: string; id: string }, b: { date: string; id: string }) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
export const withdrawn = (file: BenchmarkFile, id: string) => file.corrections.some((item) => item.result === id && item.withdrawn);
export const correctionsOf = (file: BenchmarkFile, id: string) => file.corrections.filter((item) => item.result === id).sort((a, b) => a.date.localeCompare(b.date));

export const newestTestSet = (file: BenchmarkFile): BenchmarkTestSet | undefined =>
  [...file.testSets].filter((set) => file.results.some((item) => item.testSet === set.version && !withdrawn(file, item.id)))
    .sort((a, b) => newest({ ...a, id: a.version }, { ...b, id: b.version }))[0];

/**
 * The newest run of each setup, best first, apart for those that reasoned, with one level each, and those that did
 * not. Only runs of one test set and one language can be compared.
 */
export function compareResults(file: BenchmarkFile, { testSet, language, skill, only }: {
  testSet: string; language: BenchmarkResult['language']; skill?: boolean; /** Which ones to show. The others still count as compared, so a choice never changes what is clear. */ only?: (result: BenchmarkResult) => boolean;
}): BenchmarkList[] {
  const setups = new Map<string, BenchmarkResult[]>();
  for (const item of [...file.results].sort(newest)) {
    if (item.testSet !== testSet || item.language !== language || (skill !== undefined && Boolean(item.skill) !== skill)) continue;
    const key = setupKey(item);
    setups.set(key, [...setups.get(key) ?? [], item]);
  }
  const found = [...setups.values()].flatMap((runs): BenchmarkEntry[] => {
    const result = runs.find((item) => !withdrawn(file, item.id));
    return result ? [{ result, range: scoreRange(result), corrections: correctionsOf(file, result.id), earlier: runs.filter((item) => item !== result), levels: [] }] : [];
  });
  const every = [...found.filter(({ result }) => result.settings.reasoning === 'off'), ...oneLevel(found.filter(({ result }) => result.settings.reasoning !== 'off'))].sort((a, b) => b.range.share - a.range.share || a.result.model.name.localeCompare(b.result.model.name) || a.result.id.localeCompare(b.result.id));
  return [false, true].flatMap((reasoned): BenchmarkList[] => {
    const all = every.filter(({ result }) => (result.settings.reasoning !== 'off') === reasoned), entries = all.filter(({ result }) => !only || only(result));
    if (!entries.length) return [];
    const apart = clearlyApart(all.map(({ result }) => ({ id: result.id, marks: marksOf(result) }))), best = entries.filter(({ range }) => range.share === entries[0]!.range.share);
    const last = entries.findLastIndex(({ result }) => best.some((top) => !apart(top.result.id, result.id)));
    return [{ reasoned, entries, close: last > 0 ? last + 1 : 0 }];
  });
}

/** Where each result stands in its list. The same score has the same place. */
export const placesOf = (lists: readonly BenchmarkList[]): ReadonlyMap<string, { place: number; close: boolean }> => new Map(lists.flatMap(({ entries, close }) =>
  entries.map(({ result, range }, at) => [result.id, { place: entries.findIndex((other) => other.range.share === range.share) + 1, close: at < close }] as const)));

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
