import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { BenchmarkResult } from '../../src/benchmark/format';
import type { Answer, Question } from './ask';
import { judge, type TestSet } from './cases';
import { hold } from './lock';
import { benchmarkFolder, privateFolder, Refused } from './private-files';
import { PROMPT_VERSION, questionOf, type Skill, writingTask } from './prompt';

/** How much is asked before the test pauses for someone to look at it. */
const FIRST_SHARE = 0.05, FIRST_LEAST = 2;
/** How often the writing task is asked to measure speed. */
export const SPEED_ROUNDS = 3;

/** Everything a result says about how it was made, fixed when a test starts. */
export interface Plan {
  id: string;
  started: string;
  model: BenchmarkResult['model'];
  engine: BenchmarkResult['engine'];
  settings: BenchmarkResult['settings'] & { maxOutputTokens: number };
  computer: BenchmarkResult['computer'];
  lumenVersion: string;
  promptVersion: string;
  /** With a digest of its text, so a test never continues with another skill than it began with. */
  skill: { name: string; version: string; hash: string } | null;
  language: BenchmarkResult['language'];
  testSet: { version: string; hash: string; cases: number; privateCount: number };
  runs: number;
  /** The day its prices were read, for a paid model. */
  priceDate: string | null;
  notes: string | null;
}

export type Verdict = 'right' | 'wrong' | 'failed';

export type Entry =
  | { type: 'plan'; plan: Plan }
  | ({ type: 'answer'; key: string; at: string; verdict: Verdict } & Omit<Answer, 'text'> & { text: string })
  | ({ type: 'speed'; key: string; at: string } & Omit<Answer, 'text'>)
  | { type: 'memory'; at: string; loadBytes: number | null; peakBytes: number | null }
  | { type: 'stopped'; at: string };

export interface RunState {
  plan: Plan;
  answers: Map<string, Extract<Entry, { type: 'answer' }>>;
  speeds: Map<string, Extract<Entry, { type: 'speed' }>>;
  memory: { loadBytes: number | null; peakBytes: number | null };
  stopped: boolean;
  /** Of the whole file, so that a result can later be compared with the answers behind it. */
  digest: string;
}

const runsFolder = (folder: string) => join(folder, 'runs');
const pathOf = (folder: string, id: string) => {
  if (!/^[a-z0-9][a-z0-9.-]{0,99}$/.test(id)) throw new Refused('run', 'That is not the id of a test.');
  return join(runsFolder(folder), `${id}.jsonl`);
};

/** Adds one line, on disk before this returns. */
function add(folder: string, id: string, entry: Entry) {
  const file = openSync(pathOf(folder, id), 'a', 0o600);
  try {
    writeSync(file, `${JSON.stringify(entry)}\n`);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

export function listRuns(folder = benchmarkFolder()): string[] {
  return existsSync(runsFolder(folder)) ? readdirSync(runsFolder(folder)).filter((name) => name.endsWith('.jsonl')).map((name) => name.slice(0, -6)).sort() : [];
}

export function readRun(id: string, folder = benchmarkFolder()): RunState {
  const path = pathOf(folder, id);
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new Refused('run', `There is no test ${id}.`);
  const written = readFileSync(path, 'utf8'), lines = written.split('\n');
  lines.pop();
  const entries = lines.flatMap((line): Entry[] => {
    try {
      return [JSON.parse(line) as Entry];
    } catch {
      // Half written when the program stopped in the middle of it. That question is asked again.
      return [];
    }
  });
  const first = entries[0];
  if (first?.type !== 'plan') throw new Refused('run', `The test ${id} cannot be read.`);
  const state: RunState = { plan: first.plan, answers: new Map(), speeds: new Map(), memory: { loadBytes: null, peakBytes: null }, stopped: false, digest: `sha256:${createHash('sha256').update(written).digest('hex')}` };
  const most = (a: number | null, b: number | null) => a === null ? b : b === null ? a : Math.max(a, b);
  for (const entry of entries) {
    if (entry.type === 'answer' && !state.answers.has(entry.key)) state.answers.set(entry.key, entry);
    else if (entry.type === 'speed' && !state.speeds.has(entry.key)) state.speeds.set(entry.key, entry);
    else if (entry.type === 'memory') state.memory = { loadBytes: most(state.memory.loadBytes, entry.loadBytes), peakBytes: most(state.memory.peakBytes, entry.peakBytes) };
    else if (entry.type === 'stopped') state.stopped = true;
  }
  return state;
}

/** What the paid tests on this computer say they cost, in billionths of a dollar. Undefined when there are none. */
export function paidBefore(folder = benchmarkFolder()): number | undefined {
  const paid = listRuns(folder).map((id) => readRun(id, folder)).filter(({ plan }) => !plan.model.open);
  return paid.length ? paid.flatMap(({ answers, speeds }) => [...answers.values(), ...speeds.values()]).reduce((sum, { cost }) => sum + (cost ?? 0), 0) : undefined;
}

export function startRun(plan: Plan, folder = benchmarkFolder()) {
  privateFolder(folder);
  privateFolder(runsFolder(folder));
  if (existsSync(pathOf(folder, plan.id))) throw new Refused('run', `The test ${plan.id} already exists. Continue it instead.`);
  add(folder, plan.id, { type: 'plan', plan });
}

export function stopRun(id: string, folder = benchmarkFolder()) {
  if (readRun(id, folder).stopped) return;
  const release = hold(runsFolder(folder), id, 'This test is running in another window. Press Ctrl+C there first.');
  try {
    add(folder, id, { type: 'stopped', at: new Date().toISOString() });
  } finally {
    release();
  }
}

/** Every question of every round. The first few are spread over the whole set, then come the rest in order. */
export function orderOf({ cases }: Pick<TestSet, 'cases'>, runs: number): { key: string; index: number }[] {
  const all = Array.from({ length: runs }, (_, run) => cases.map(({ id }, index) => ({ key: `${id}#${run + 1}`, index }))).flat();
  const first = firstPart(all.length);
  const chosen = new Set(Array.from({ length: first }, (_, nth) => Math.floor((nth + 0.5) * cases.length / first) % cases.length));
  return [...all.filter((_, at) => chosen.has(at)), ...all.filter((_, at) => !chosen.has(at))];
}

export const firstPart = (total: number) => Math.min(total, Math.max(FIRST_LEAST, Math.ceil(total * FIRST_SHARE)));

export interface Progress { done: number; total: number; right: number; wrong: number; failed: number }

export function progressOf({ plan, answers }: RunState): Progress {
  const count = (verdict: Verdict) => [...answers.values()].filter((item) => item.verdict === verdict).length;
  return { done: answers.size, total: plan.testSet.cases * plan.runs, right: count('right'), wrong: count('wrong'), failed: count('failed') };
}

export interface RunOptions {
  id: string;
  set: TestSet;
  skill: Skill | null;
  skillHash: string | null;
  /** Asks once. It throws `Interrupted` or `Refused` when the next question would fail too. */
  ask: (question: Question) => Promise<Answer>;
  /** Goes on to the end, after someone looked at the first part. */
  whole: boolean;
  /** Becomes true to pause after the question being asked. */
  pause?: () => boolean;
  /** Read once the model is loaded and again at the end. */
  memory?: (() => { loadBytes: number | null; peakBytes: number | null }) | undefined;
  onProgress?: (progress: Progress, verdict: Verdict) => void;
  folder?: string;
}

/**
 * Asks the questions of one test that have no answer yet, one after another, and writes down each answer
 * before the next question. Stopping it at any point, even by a crash, loses at most the question being
 * asked: that one is asked again, and what it may have cost stays counted.
 */
export async function runQuestions({ id, set, skill, skillHash, ask, whole, pause = () => false, memory, onProgress, folder = benchmarkFolder() }: RunOptions): Promise<'paused' | 'done'> {
  const release = hold(runsFolder(folder), id, 'This test is already running in another window.');
  try {
    // A half written last line is closed, so that the next one starts afresh.
    if (existsSync(pathOf(folder, id)) && !readFileSync(pathOf(folder, id), 'utf8').endsWith('\n')) appendFileSync(pathOf(folder, id), '\n');
    const state = readRun(id, folder);
    const { plan } = state;
    if (state.stopped) throw new Refused('run', 'This test was stopped for good. Start a new one.');
    if (plan.testSet.hash !== set.hash || plan.promptVersion !== PROMPT_VERSION || (plan.skill?.hash ?? null) !== skillHash) {
      throw new Refused('run', 'The questions, the instructions or the skill have changed since this test began. Start a new one.');
    }
    const order = orderOf(set, plan.runs);
    const wanted = whole ? order : order.slice(0, firstPart(order.length));
    const { maxOutputTokens } = plan.settings;
    const waiting = wanted.filter(({ key }) => !state.answers.has(key));
    // Nothing is added to a finished test: its result names the file as it was.
    if (whole && !waiting.length && state.speeds.size >= SPEED_ROUNDS) return 'done';
    if (plan.model.open && (waiting.length || whole && state.speeds.size < SPEED_ROUNDS)) {
      // The first question after loading a model is slow in a way no later one is, so it is thrown away.
      await ask(writingTask(plan.language, 16));
      if (memory) add(folder, id, { type: 'memory', at: new Date().toISOString(), ...memory() });
    }
    for (const { key, index } of waiting) {
      if (pause()) return 'paused';
      const item = set.cases[index]!;
      const answer = await ask(questionOf(item, maxOutputTokens, skill));
      const verdict: Verdict = answer.failed ? 'failed' : judge(item, answer.text) ? 'right' : 'wrong';
      const entry: Extract<Entry, { type: 'answer' }> = { type: 'answer', key, at: new Date().toISOString(), verdict, ...answer };
      add(folder, id, entry);
      state.answers.set(key, entry);
      onProgress?.(progressOf(state), verdict);
    }
    if (whole) {
      for (let round = 1; round <= SPEED_ROUNDS; round += 1) {
        if (state.speeds.has(`speed#${round}`)) continue;
        if (pause()) return 'paused';
        const { text: _, ...speed } = await ask(writingTask(plan.language, 1_024));
        add(folder, id, { type: 'speed', key: `speed#${round}`, at: new Date().toISOString(), ...speed });
      }
      if (plan.model.open && memory) add(folder, id, { type: 'memory', at: new Date().toISOString(), loadBytes: null, peakBytes: memory().peakBytes });
    }
    return whole ? 'done' : 'paused';
  } finally {
    release();
  }
}
