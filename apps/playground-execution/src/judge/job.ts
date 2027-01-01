import { Buffer } from 'node:buffer';
import { z } from 'zod';

export const JUDGE_LANGUAGES = ['python', 'javascript'] as const;
export type JudgeLanguage = (typeof JUDGE_LANGUAGES)[number];

const COMMAND = '__ttr_judge_v1__';
const MAX_PAYLOAD_CHARS = 48_000;
const MAX_FEEDBACK_CHARS = 4096;
const MAX_DURATION_MS = 120_000;
const MEMORY_NOTE =
  'The program was stopped. It may have used too much memory.';

// JSON can carry half a character. The launcher cannot encode one, so it
// becomes the replacement character here, on both sides of the comparison.
const wellFormed = (text: string) => text.toWellFormed();
const Text = z.string().max(4096).transform(wellFormed);
const JudgeJob = z.object({
  cases: z
    .array(z.object({ input: Text, expected: Text, visible: z.boolean() }))
    .min(1)
    .max(10),
  language: z.enum(JUDGE_LANGUAGES),
  source: z
    .string()
    .min(1)
    .max(16_000)
    .refine((source) => !source.includes('\0'))
    .transform(wellFormed),
});
export type JudgeJob = z.infer<typeof JudgeJob>;
export type JudgeCase = JudgeJob['cases'][number];

/** What enters the machine for one case. It has no room for expected output. */
export interface CaseInput {
  mode: 'judge';
  language: JudgeLanguage;
  source: string;
  stdin: string;
}

/** What one launch reported, already checked for shape and size. */
export interface CaseRun {
  exitCode: number;
  outcome: 'exited' | 'timeout' | 'output_limit';
  stdout: string;
  stderr: string;
  durationMs: number;
}

export type Reason =
  | 'passed'
  | 'wrong_answer'
  | 'runtime_error'
  | 'time_limit'
  | 'output_limit';

export interface CaseResult {
  index: number;
  passed: boolean;
  visible: boolean;
  reason: Reason;
  durationMs?: number;
  output?: string;
  stderr?: string;
}

/** Returns nothing for a job this service cannot judge; never says why. */
export function parseJudgeCommand(
  command: readonly string[]
): JudgeJob | undefined {
  const [name, payload, ...rest] = command;
  if (
    name !== COMMAND ||
    !payload ||
    rest.length ||
    payload.length > MAX_PAYLOAD_CHARS ||
    !/^[A-Za-z0-9_-]+$/u.test(payload)
  ) {
    return undefined;
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.from(payload, 'base64url')
    );
    return JudgeJob.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

function reasonFor(run: CaseRun, expected: string): Reason {
  if (run.outcome === 'timeout') return 'time_limit';
  if (run.outcome === 'output_limit') return 'output_limit';
  if (run.exitCode !== 0) return 'runtime_error';
  // Only standard output is the answer; a warning on standard error is not.
  return run.stdout.trimEnd() === expected.trimEnd()
    ? 'passed'
    : 'wrong_answer';
}

// PostgreSQL text cannot hold NUL, and a cut must not leave half a character.
function feedback(text: string) {
  return text
    .slice(0, MAX_FEEDBACK_CHARS)
    .replaceAll('\0', '\uFFFD')
    .toWellFormed();
}

/**
 * Runs every case, visible ones first, one launch each. A program that saves
 * its input can therefore only pass earlier visible input on, which the
 * learner already sees. Results return in the job's own order.
 */
export async function judgeCases(
  job: JudgeJob,
  launch: (input: CaseInput) => Promise<CaseRun>
): Promise<CaseResult[]> {
  const order = job.cases
    .map((testCase, index) => ({ testCase, index }))
    .sort((a, b) => Number(b.testCase.visible) - Number(a.testCase.visible));
  const results: CaseResult[] = [];
  for (const { testCase, index } of order) {
    const run = await launch({
      mode: 'judge',
      language: job.language,
      source: job.source,
      stdin: testCase.input,
    });
    const reason = reasonFor(run, testCase.expected);
    // A program the kernel killed leaves no message of its own.
    const stderr =
      run.outcome === 'exited' && run.exitCode === 137 && !run.stderr
        ? MEMORY_NOTE
        : run.stderr;
    results.push({
      index,
      passed: reason === 'passed',
      visible: testCase.visible,
      reason,
      // A hidden case carries its verdict alone, without even its duration.
      ...(testCase.visible
        ? {
            durationMs: Math.min(run.durationMs, MAX_DURATION_MS),
            output: feedback(run.stdout),
            stderr: feedback(stderr),
          }
        : {}),
    });
  }
  return results.sort((a, b) => a.index - b.index);
}

/** The `judge_result` event text the learner pages read. */
export function judgeReport(results: CaseResult[]) {
  return JSON.stringify({
    passed: results.every(({ passed }) => passed),
    results,
    total: results.length,
  });
}

const ADDITION = { input: '20 22\n', expected: '42', visible: false };
const CHECK_SOURCES: Record<JudgeLanguage, { right: string; wrong: string }> = {
  python: {
    right:
      'import sys\na, b = map(int, input().split())\nprint("note", file=sys.stderr)\nprint(a + b)\n',
    wrong: 'a, b = map(int, input().split())\nprint(a - b)\n',
  },
  javascript: {
    right:
      "const [a, b] = require('node:fs').readFileSync(0, 'utf8').split(' ').map(Number);\nconsole.error('note');\nconsole.log(a + b);\n",
    wrong:
      "const [a, b] = require('node:fs').readFileSync(0, 'utf8').split(' ').map(Number);\nconsole.log(a - b);\n",
  },
};

/** A language counts only if the right program passes and the wrong one fails. */
export async function checkLanguages(
  launch: (input: CaseInput) => Promise<CaseRun>
): Promise<JudgeLanguage[]> {
  const passed: JudgeLanguage[] = [];
  for (const language of JUDGE_LANGUAGES) {
    const { right, wrong } = CHECK_SOURCES[language];
    const judge = async (source: string) =>
      (await judgeCases({ cases: [ADDITION], language, source }, launch))[0]
        ?.reason;
    if (
      (await judge(right)) === 'passed' &&
      (await judge(wrong)) === 'wrong_answer'
    ) {
      passed.push(language);
    }
  }
  return passed;
}
