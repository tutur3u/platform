import { z } from 'zod';
import { redact } from '../secrets/redact';
import { type BenchmarkFile, COMPUTERS, FORMAT } from './format';

/** One problem in a results file: where it is and what is wrong. It never repeats the text itself. */
export interface Problem { at: string; problem: string }

export class InvalidBenchmark extends Error {
  constructor(readonly problems: readonly Problem[]) {
    super(`The benchmark results cannot be used:\n${problems.map(({ at, problem }) => `- ${at || 'file'}: ${problem}`).join('\n')}`);
    this.name = 'InvalidBenchmark';
  }
}

const PRIVATE: readonly [RegExp, string][] = [
  [/[\p{Cc}\p{Cf}\p{Co}]/u, 'holds an invisible character'],
  [/^\s*~?\/|(?:^|[\s"'`(=:,;])(?:~|\.{1,2})?\/[\w.~]|\/(?:Users|home|root|private|var|tmp|Volumes|opt|etc|Library|Applications|mnt)(?:\/|$)|\b[a-z]:[\\/]|\\/iu, 'looks like a path'],
  [/:\/\//, 'holds a web address'],
  [/[^\s@]+@(?:[\w-]+\.)+\p{L}{2,}/u, 'looks like an email address'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b|\b(?:[0-9a-f]{1,4}:){3,}[0-9a-f:]*/i, 'looks like a network address'],
  [/\b[\w-]+\.(?:local|lan|home|internal|localdomain|corp|ts\.net)\b|\blocalhost\b/i, 'looks like a computer name'],
  [/\p{L}['’]s\s+(?:Mac|iMac|PC|laptop)|[\w]+-(?:macbook|imac|mac-?mini|mac-?studio|mac-?pro|laptop|desktop|pc)\b|\b(?:desktop|laptop)-[A-Z0-9]{5,}\b/iu, 'looks like a computer name'],
  [/\b(?:gh[pousr]_|github_pat_|hf_|glpat-|xox[abprs]-|AKIA|ASIA|ya29\.|sk_|pk_|rk_|eyJ)[\w.-]{8,}|-----BEGIN/, 'looks like a key'],
];

/** Long letters and digits in one piece. Names of models have separators long before this. */
const RANDOM = /[A-Za-z0-9_-]{24,}/g;
const looksRandom = (text: string) => (text.match(RANDOM) ?? []).some((part) =>
  part.split(/[-_]/).some((piece) => piece.length >= 32 || (piece.length >= 20 && /[a-z]/.test(piece) && /[A-Z]/.test(piece) && /\d/.test(piece))));

/**
 * Why a text may not be published, or undefined. `names` are texts that must not appear at all, such as
 * the name of the computer and the account the tests ran on.
 */
export function privateText(text: string, names: readonly string[] = []): string | undefined {
  const plain = text.normalize('NFKC');
  if (redact(plain) !== plain || looksRandom(plain)) return 'looks like a key';
  for (const [pattern, problem] of PRIVATE) if (pattern.test(text) || pattern.test(plain)) return problem;
  const folded = plain.toLowerCase();
  if (names.some((name) => name.trim().length >= 3 && folded.includes(name.trim().toLowerCase()))) return 'holds a name from this computer';
}

const DIGEST = /^sha256:[0-9a-f]{12,64}$/;
const MARKS = /^\d{1,1000}$/;
const text = (most: number) => z.string().trim().min(1).max(most);
const slug = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,99}$/);
const count = z.number().int().nonnegative().max(1_000_000);
const some = count.min(1);
const bytes = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value);
}, 'is not a real day');
const perLanguage = z.strictObject({ en: count, vi: count });

const result = z.strictObject({
  id: slug,
  date: day,
  model: z.strictObject({
    name: text(80), id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/), version: text(100).nullable(),
    maker: text(60).nullable(), open: z.boolean(), compression: text(40).nullable(),
  }),
  engine: z.strictObject({ name: text(60), version: text(40).nullable() }),
  settings: z.strictObject({
    contextTokens: some.max(100_000_000).nullable(), maxOutputTokens: some.nullable(),
    reasoning: text(20).nullable(), temperature: z.number().min(0).max(2).nullable(),
  }),
  computer: z.strictObject({ kind: z.enum(COMPUTERS), chip: text(60), memoryGb: z.number().int().positive().max(4_096) }).nullable(),
  lumenVersion: text(40).nullable(),
  promptVersion: slug,
  skill: z.strictObject({ name: text(80), version: text(40) }).nullable(),
  language: z.enum(['en', 'vi']),
  testSet: slug,
  cases: some, runs: some.max(1_000), right: count, wrong: count, failed: count,
  marks: z.string().regex(MARKS).optional(),
  firstWordSeconds: z.number().positive().max(86_400).nullable(),
  tokensPerSecond: z.number().positive().max(1_000_000).nullable(),
  memory: z.strictObject({ loadBytes: bytes, peakBytes: bytes }),
  cost: z.strictObject({ usd: z.number().nonnegative().max(1_000_000), priceDate: day }).nullable(),
  notes: text(600).nullable(),
  record: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});

const file = z.strictObject({
  format: z.literal(FORMAT),
  testSets: z.array(z.strictObject({ version: slug, date: day, cases: perLanguage, privateCases: perLanguage })).max(1_000),
  results: z.array(result).max(20_000),
  corrections: z.array(z.strictObject({ result: slug, date: day, text: text(600), withdrawn: z.boolean() })).max(20_000),
});

function* texts(value: unknown, at = ''): IterableIterator<[string, string]> {
  if (typeof value === 'string') yield [at, value];
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) yield* texts(item, at ? `${at}.${key}` : key);
  }
}

function* disagreements({ testSets, results, corrections }: BenchmarkFile, today: string): IterableIterator<Problem> {
  const late = (date: string) => date > today;
  const sets = new Map(testSets.map((item) => [item.version, item]));
  if (sets.size !== testSets.length) yield { at: 'testSets', problem: 'has the same version twice' };
  for (const [index, item] of testSets.entries()) {
    const at = `testSets.${index}`;
    if (late(item.date)) yield { at: `${at}.date`, problem: 'is in the future' };
    for (const language of ['en', 'vi'] as const) {
      if (item.privateCases[language] > item.cases[language]) yield { at: `${at}.privateCases.${language}`, problem: 'is more than all cases' };
    }
  }
  const known = new Map<string, BenchmarkFile['results'][number]>();
  for (const [index, item] of results.entries()) {
    const at = `results.${index}`;
    if (known.has(item.id)) yield { at: `${at}.id`, problem: 'is used twice' };
    known.set(item.id, item);
    const set = sets.get(item.testSet);
    if (!set) yield { at: `${at}.testSet`, problem: 'is not one of testSets' };
    else {
      // A part of the test set is a try-out, never a result to publish.
      if (item.cases !== set.cases[item.language]) yield { at: `${at}.cases`, problem: 'is not the whole test set' };
      if (item.date < set.date) yield { at: `${at}.date`, problem: 'is before its test set' };
    }
    if (late(item.date)) yield { at: `${at}.date`, problem: 'is in the future' };
    if (item.right + item.wrong + item.failed !== item.cases * item.runs) yield { at, problem: 'right, wrong and failed do not add up to cases times runs' };
    const marks = [...item.marks ?? ''].map(Number);
    if (item.marks !== undefined && (marks.length !== item.cases || marks.some((times) => times > item.runs) || marks.reduce((sum, times) => sum + times, 0) !== item.right)) yield { at: `${at}.marks`, problem: 'do not agree with the cases and the right answers' };
    if (item.model.open !== Boolean(item.computer)) yield { at: `${at}.computer`, problem: item.model.open ? 'is needed for an open model' : 'must be null for a closed model' };
    if (item.model.open && item.cost) yield { at: `${at}.cost`, problem: 'must be null for an open model' };
    if (!item.model.open && (item.memory.loadBytes !== null || item.memory.peakBytes !== null)) yield { at: `${at}.memory`, problem: 'cannot be known for a closed model' };
    if (item.memory.loadBytes && item.memory.peakBytes && item.memory.peakBytes < item.memory.loadBytes) yield { at: `${at}.memory`, problem: 'peaks below what loading takes' };
    if (item.cost && item.cost.priceDate > item.date) yield { at: `${at}.cost.priceDate`, problem: 'is after the run' };
    if (item.right + item.wrong === 0 && (item.firstWordSeconds !== null || item.tokensPerSecond !== null)) yield { at, problem: 'has a speed without any answer' };
  }
  for (const [index, item] of corrections.entries()) {
    const at = `corrections.${index}`;
    const about = known.get(item.result);
    if (!about) yield { at: `${at}.result`, problem: 'is not one of results' };
    else if (item.date < about.date) yield { at: `${at}.date`, problem: 'is before the run' };
    if (late(item.date)) yield { at: `${at}.date`, problem: 'is in the future' };
  }
}

/** The last day anywhere on Earth: a run from this evening in Hanoi is not in the future in London. */
const lastDay = (now: number) => new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);

/** Accepts a whole valid file or throws `InvalidBenchmark` with everything wrong in it. */
export function checkBenchmark(input: unknown, { names = [], now = Date.now() }: { names?: readonly string[]; now?: number } = {}): BenchmarkFile {
  const problems: Problem[] = [];
  for (const [at, value] of texts(input)) {
    if (/^results\.\d+\.(?:model\.version|record)$/.test(at) && DIGEST.test(value)) continue;
    // As long as a key, but only digits, and they have to agree with the right answers below.
    if (/^results\.\d+\.marks$/.test(at) && MARKS.test(value)) continue;
    const problem = privateText(value, names);
    if (problem) problems.push({ at: privateText(at) ? 'file' : at, problem });
  }
  const parsed = file.safeParse(input);
  if (!parsed.success) {
    // A name the format does not know could itself be private, so only its place is said.
    problems.push(...parsed.error.issues.map((issue) => ({ at: issue.path.join('.'),
      problem: issue.code === 'unrecognized_keys' ? 'has a field the format does not know' : issue.code === 'custom' ? issue.message : `is not valid (${issue.code})` })));
  } else problems.push(...disagreements(parsed.data as BenchmarkFile, lastDay(now)));
  if (problems.length) throw new InvalidBenchmark(problems);
  return parsed.data as BenchmarkFile;
}

const stable = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);

/** What a new file changed or left out of the published one. Only adding is allowed. */
export function checkHistory(published: BenchmarkFile, next: BenchmarkFile): Problem[] {
  const problems: Problem[] = [];
  const compare = <T>(at: string, before: readonly T[], after: readonly T[], key: (item: T) => string) => {
    const kept = new Map(after.map((item) => [key(item), stable(item)]));
    for (const item of before) {
      const now = kept.get(key(item));
      if (now === undefined) problems.push({ at: `${at}.${key(item)}`, problem: 'was removed' });
      else if (now !== stable(item)) problems.push({ at: `${at}.${key(item)}`, problem: 'was changed: add a correction instead' });
    }
  };
  compare('testSets', published.testSets, next.testSets, (item) => item.version);
  compare('results', published.results, next.results, (item) => item.id);
  compare('corrections', published.corrections, next.corrections, (item) => `${item.result} ${item.date} ${stable(item)}`);
  return problems;
}
