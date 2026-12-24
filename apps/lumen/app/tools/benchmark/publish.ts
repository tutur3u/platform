import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { checkBenchmark, checkHistory } from '../../src/benchmark/check';
import type { BenchmarkCase } from '../../src/benchmark/examples';
import { type BenchmarkCorrection, type BenchmarkFile, type BenchmarkResult, type BenchmarkTestSet, FORMAT } from '../../src/benchmark/format';
import { dayOf, givesAway, judge, type TestSet } from './cases';
import { progressOf, type RunState, SPEED_ROUNDS } from './engine';
import { dollars } from './prices';
import { REPOSITORY, Refused } from './private-files';

const middle = (values: readonly (number | null)[]): number | null => {
  const known = values.filter((value): value is number => value !== null && value > 0).sort((a, b) => a - b);
  if (!known.length) return null;
  return (known[Math.floor((known.length - 1) / 2)]! + known[Math.ceil((known.length - 1) / 2)]!) / 2;
};
const digits = (value: number | null, places: number) => value === null ? null : Math.max(10 ** -places, Number(value.toFixed(places)));

/** What one finished test says. What was not measured, or not measured completely, stays empty. */
export function resultOf(state: RunState, set: Pick<TestSet, 'cases' | 'hash'>): BenchmarkResult {
  const { plan, answers, speeds } = state;
  const { done, total } = progressOf(state);
  if (state.stopped) throw new Refused('publish', 'This test was stopped, so it has no result.');
  if (done !== total || speeds.size < SPEED_ROUNDS) throw new Refused('publish', 'This test is not finished. Continue it first.');
  if (!plan.testSet.privateCount) throw new Refused('publish', 'This test ran without the private questions, so it is only a try-out.');
  if (set.hash !== plan.testSet.hash) throw new Refused('publish', 'The questions have changed since this test. Give --private-cases as it was.');
  // Judged once more, so what was written down as right is right by the rule and by nothing else.
  for (const item of set.cases) {
    for (let round = 1; round <= plan.runs; round += 1) {
      const answer = answers.get(`${item.id}#${round}`);
      if (answer?.verdict !== (answer?.failed ? 'failed' : judge(item, answer?.text ?? '') ? 'right' : 'wrong')) {
        throw new Refused('publish', `The saved answer to ${item.id} was not judged by the rule. Someone changed the file of this test, so it has no result.`);
      }
    }
  }
  return figuresOf(state);
}

/** One digit a question, in the order of their ids. Undefined when a digit cannot hold how often each was asked. */
function marksIn({ plan, answers }: RunState): string | undefined {
  if (plan.runs > 9) return;
  const times = new Map<string, number>();
  for (const { key, verdict } of answers.values()) { const id = key.slice(0, key.lastIndexOf('#')); times.set(id, (times.get(id) ?? 0) + Number(verdict === 'right')); }
  return [...times].sort(([a], [b]) => a < b ? -1 : 1).map(([, right]) => right).join('');
}

/** Everything a result says about a finished test, worked out from its saved answers alone. */
function figuresOf(state: RunState): BenchmarkResult {
  const { plan, answers, speeds, memory } = state;
  const { right, wrong, failed } = progressOf(state);
  const all = [...answers.values()];
  const costs = all.map(({ cost }) => cost);
  const answered = right + wrong > 0, marks = marksIn(state);
  return {
    id: plan.id, date: dayOf(all.map(({ at }) => at).sort().at(-1)!), model: plan.model, engine: plan.engine, settings: plan.settings, computer: plan.computer,
    lumenVersion: plan.lumenVersion, promptVersion: plan.promptVersion, skill: plan.skill && { name: plan.skill.name, version: plan.skill.version },
    language: plan.language, testSet: plan.testSet.version, cases: plan.testSet.cases, runs: plan.runs, right, wrong, failed, ...(marks ? { marks } : {}),
    firstWordSeconds: answered ? digits(middle(all.map(({ firstWordSeconds }) => firstWordSeconds)), 2) : null,
    tokensPerSecond: answered ? digits(middle([...speeds.values()].map(({ tokensPerSecond }) => tokensPerSecond)), 1) : null,
    memory: plan.model.open ? memory : { loadBytes: null, peakBytes: null },
    // One answer the service did not count makes the sum unknown.
    cost: plan.model.open || !plan.priceDate || costs.some((cost) => cost === undefined) ? null
      : { usd: Number(dollars(costs.reduce<number>((sum, cost) => sum + cost!, 0)).toFixed(6)), priceDate: plan.priceDate },
    notes: plan.notes, record: state.digest,
  };
}

/** What a published result says that its saved answers do not. Nothing, unless one of them was changed. */
export function changedSince(result: BenchmarkResult, state: RunState): string[] {
  if (result.record !== state.digest) return ['record'];
  const saved = JSON.parse(JSON.stringify(figuresOf(state))) as BenchmarkResult;
  return (Object.keys({ ...saved, ...result }) as (keyof BenchmarkResult)[]).filter((name) => !isDeepStrictEqual(result[name], saved[name])
    // The first results were published before a result held these.
    && !(name === 'marks' && result.marks === undefined));
}

/** Adds one result. The whole file is checked again, and nothing already in it may change. */
export function addResult(file: BenchmarkFile, result: BenchmarkResult, set: BenchmarkTestSet, names: readonly string[], hidden: readonly BenchmarkCase[], now = Date.now()): BenchmarkFile {
  const known = file.testSets.find(({ version }) => version === set.version);
  if (known && JSON.stringify(known) !== JSON.stringify(set)) throw new Refused('publish', 'The test set has changed since it was first published. Give it a new version.');
  keepPrivate(result, set, hidden);
  return checked(file, { ...file, testSets: known ? file.testSets : [...file.testSets, set], results: [...file.results, result] }, names, now);
}

export function addCorrection(file: BenchmarkFile, correction: BenchmarkCorrection, names: readonly string[], hidden: readonly BenchmarkCase[], now = Date.now()): BenchmarkFile {
  const about = file.results.find(({ id }) => id === correction.result), set = file.testSets.find(({ version }) => version === about?.testSet);
  if (!set) throw new Refused('publish', 'There is no published result with that id.');
  keepPrivate({ notes: correction.text }, set, hidden);
  return checked(file, { ...file, corrections: [...file.corrections, correction] }, names, now);
}

/** Nothing published may give away a private question. That can only be seen with all of them at hand. */
function keepPrivate(texts: Partial<BenchmarkResult>, { privateCases }: BenchmarkTestSet, hidden: readonly BenchmarkCase[]) {
  for (const language of ['en', 'vi'] as const) {
    if (!privateCases[language] || hidden.filter((item) => item.language === language).length !== privateCases[language]) throw new Refused('cases', 'Give --private-cases with all private questions of this test set.');
  }
  const { notes, ...others } = texts;
  if (notes && givesAway(notes, hidden) || givesAway(JSON.stringify(others), hidden, false)) throw new Refused('private', 'One of the texts gives away a private question or its answer. Say it in other words.');
}

function checked(before: BenchmarkFile, after: BenchmarkFile, names: readonly string[], now: number): BenchmarkFile {
  const next = checkBenchmark(after, { names, now });
  const changed = checkHistory(before, next);
  if (changed.length) throw new Refused('publish', changed.map(({ at, problem }) => `${at} ${problem}`).join('\n'));
  return next;
}

export const readResults = (path: string): BenchmarkFile => checkBenchmark(JSON.parse(readFileSync(path, 'utf8')));

/** Written beside it and then put in its place, so the file is never half there. */
export function writeResults(path: string, file: BenchmarkFile) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { flag: 'wx' });
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* It was never made. */ }
    throw error;
  }
}

const PLACE = 'src/benchmark/results.json';
const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 30_000, maxBuffer: 64_000_000, stdio: ['ignore', 'pipe', 'ignore'] });

/**
 * The results as they were first committed: once for the history of this branch and once for each main branch
 * this repository knows. Only looking at the newest commit would take a change for the truth once it was committed.
 */
export function firstCommitted(root = REPOSITORY): BenchmarkFile[] {
  const versions = new Map<string, BenchmarkFile | undefined>();
  const version = (commit: string) => {
    const blob = /^\d+ blob (\w+)\t/.exec(git(root, 'ls-tree', commit, '--', PLACE))?.[1];
    return blob ? checkBenchmark(JSON.parse(git(root, 'cat-file', 'blob', blob))) : undefined;
  };
  let histories: string[][];
  try {
    git(root, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
    if (git(root, 'rev-parse', '--is-shallow-repository').trim() !== 'false') throw new Error('Part of the history is missing');
    const lines = (...args: string[]) => git(root, ...args).split('\n').filter(Boolean);
    // Without its full history, git leaves out a change that a merge later dropped.
    histories = ['HEAD', ...lines('for-each-ref', '--format=%(refname)', 'refs/heads/main', 'refs/remotes/origin/main')]
      .map((branch) => lines('rev-list', '--full-history', '--date-order', '--reverse', branch, '--', PLACE));
  } catch {
    throw new Refused('git', 'The history of the results could not be read in full, so nobody can tell whether published results were changed.');
  }
  return histories.map((commits) => {
    const first: BenchmarkFile = { format: FORMAT, testSets: [], results: [], corrections: [] };
    for (const commit of commits) {
      if (!versions.has(commit)) versions.set(commit, version(commit));
      const { testSets, results, corrections } = versions.get(commit) ?? first;
      first.testSets.push(...testSets.filter((item) => !first.testSets.some((known) => known.version === item.version)));
      first.results.push(...results.filter((item) => !first.results.some((known) => known.id === item.id)));
      first.corrections.push(...corrections.filter((item) => !first.corrections.some((known) => isDeepStrictEqual(known, item))));
    }
    return first;
  });
}

/**
 * Reads the results to add to them, and refuses them when anything was changed or removed since it was first
 * committed. A change that was committed by mistake can still be undone by a later commit.
 */
export function unchangedResults(root = REPOSITORY): BenchmarkFile {
  const file = readResults(`${root}/${PLACE}`);
  const changed = new Set(firstCommitted(root).flatMap((before) => checkHistory(before, file)).map(({ at, problem }) => `${at} ${problem}`));
  if (changed.size) throw new Refused('publish', `Published results were changed by hand, or the main branch holds newer ones. Undo the change or merge first.\n${[...changed].join('\n')}`);
  return file;
}
