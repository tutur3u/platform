import { z } from 'zod';
import { createHash } from 'node:crypto';
import { type BenchmarkCase, EXAMPLES, NOT_FOUND } from '../../src/benchmark/examples';
import type { BenchmarkLanguage } from '../../src/benchmark/format';
import { EN_CASES } from './cases-en';
import { VI_CASES } from './cases-vi';
import { readPrivateFile, Refused } from './private-files';

/** Give it a new name and day with every change to a case, public or private. */
export const TEST_SET = { version: '2026-12', date: '2026-12-23' };

/** The day in Vietnam, where the tests are made. Every day in the results is one of these, so none is before another by its time zone alone. */
export const dayOf = (time: number | string) => new Date(new Date(time).getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

export const PUBLIC_CASES: readonly BenchmarkCase[] = [...EXAMPLES, ...EN_CASES, ...VI_CASES];

const words = z.string().trim().min(1).max(200);
const privateFile = z.strictObject({
  version: z.string(),
  cases: z.array(z.strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/), language: z.enum(['en', 'vi']), kind: z.enum(['find', 'combine', 'count', 'missing']),
    notes: z.string().min(1).max(8_000), question: z.string().min(1).max(1_000),
    needs: z.array(z.array(words).min(1)).min(1).max(20), never: z.array(words).max(20),
  })).min(1).max(1_000),
});

/** The questions kept out of the repository, so that no model can be trained or tuned on them. */
export function readPrivateCases(path: string, version = TEST_SET.version): BenchmarkCase[] {
  let json: unknown;
  const text = readPrivateFile(path, 2_000_000, 'file of private questions');
  try {
    json = JSON.parse(text);
  } catch {
    throw new Refused('cases', 'The file of private questions is not valid JSON.');
  }
  const parsed = privateFile.safeParse(json);
  // Only the place is said: a message must not repeat a private question.
  if (!parsed.success) throw new Refused('cases', `The file of private questions is not valid at ${parsed.error.issues[0]?.path.join('.') || 'its start'}.`);
  if (parsed.data.version !== version) throw new Refused('cases', `The private questions belong to another test set than ${version}.`);
  return parsed.data.cases;
}

export interface TestSet {
  language: BenchmarkLanguage;
  cases: BenchmarkCase[];
  privateCount: number;
  /** Changes with any change to any case, so a test never continues with other questions than it began with. */
  hash: string;
}

export function testSet(language: BenchmarkLanguage, hidden: readonly BenchmarkCase[]): TestSet {
  const mine = (item: BenchmarkCase) => item.language === language;
  const cases = [...PUBLIC_CASES.filter(mine), ...hidden.filter(mine)];
  if (new Set(cases.map(({ id }) => id)).size !== cases.length) throw new Refused('cases', 'Two questions have the same id.');
  const broken = cases.find((item) => problemOf(item));
  if (broken) throw new Refused('cases', `The question ${broken.id} ${problemOf(broken)}.`);
  return { language, cases, privateCount: hidden.filter(mine).length, hash: createHash('sha256').update(JSON.stringify(cases)).digest('hex') };
}

/** A question whose own expected answer would be judged wrong, or that is meant to have no answer but says one. */
export function problemOf({ language, kind, needs, never }: BenchmarkCase): string | undefined {
  const none = needs.length === 1 && needs[0]!.length === 1 && needs[0]![0] === NOT_FOUND[language];
  if ((kind === 'missing') !== none) return 'does not say correctly whether it has an answer';
  if (!judge({ language, kind, needs, never }, needs.map((group) => group[0]).join(', '))) return 'would judge its own answer wrong';
}

/** 1,250 and 1.250 and 1 250 are the same number, 12.5 and 12,5 too. */
const numbers = (text: string) => text
  .replace(/(?<![\d.,])\d{1,3}(?:([., \u00a0\u202f])\d{3})(?:\1\d{3})*(?!\d)/g, (match) => match.replace(/\D/g, ''))
  .replace(/(\d),(\d)/g, '$1.$2').replace(/(\d+\.\d*?)0+(?!\d)/g, '$1').replace(/(\d)\.(?!\d)/g, '$1');

const plain = (text: string) => ` ${numbers(text.normalize('NFC').toLowerCase().replace(/[*_`#>"“”‘’']/g, (mark) => /['’]/.test(mark) ? "'" : ' '))
  .replace(/(?<!\d)\.|\.(?!\d)|[^\p{L}\p{N}.:'%/-]+/gu, ' ').replace(/\s+/g, ' ').trim()} `;

/** Whole words and numbers only: "46" is not in "146", nor "an" in "Lan". */
function holds(answer: string, wanted: string) {
  const text = plain(answer), part = plain(wanted).trim();
  for (let at = text.indexOf(part); part && at >= 0; at = text.indexOf(part, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(text[at - 1]!) && !/[\p{L}\p{N}]/u.test(text[at + part.length]!) && !/\d\.$/.test(text.slice(0, at)) && !/^\.\d/.test(text.slice(at + part.length))) return true;
  }
  return false;
}

/** The fixed rule: every group is met, nothing wrong is said, and "not found" is said only when it is true. */
export function judge({ language, kind, needs, never }: Pick<BenchmarkCase, 'language' | 'kind' | 'needs' | 'never'>, answer: string): boolean {
  const none = holds(answer, NOT_FOUND[language]);
  if (kind === 'missing') return none && !never.some((wrong) => holds(answer, wrong));
  return !none && needs.every((group) => group.some((wanted) => holds(answer, wanted))) && !never.some((wrong) => holds(answer, wrong));
}

const wordsOf = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** So many words in a row are a quote. */
const QUOTE = 5;

/** Whether a text gives away a private question: a part of its words, or, with `answers`, one of its answers. */
export function givesAway(text: string, hidden: readonly BenchmarkCase[], answers = true): boolean {
  const said = ` ${wordsOf(text).join(' ')} `;
  const quotes = (part: string) => {
    const all = wordsOf(part), length = Math.min(QUOTE, all.length);
    return all.some((_, at) => at + length <= all.length && said.includes(` ${all.slice(at, at + length).join(' ')} `));
  };
  return hidden.some(({ language, notes, question, needs }) => quotes(notes) || quotes(question)
    || answers && needs.flat().some((answer) => answer !== NOT_FOUND[language] && holds(text, answer)));
}
