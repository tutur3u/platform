import { z } from 'zod';
import type { ChatTurn } from '../chat/types';
import { plainWords } from '../domain/plain-text';
import { normalized } from '../domain/unicode';
import { LumenError } from '../errors';
import { ANSWER_CHARS, LOCALES, type Locale } from '../generate/types';
import { redactStoredText } from '../secrets/redact';
import { ANSWER_LIMIT, ASK_KINDS, ASK_LIMITS, type AskCard, type AskPick, type AskQuestion, cardOf } from './types';
import { asksDays, asksValue, valueQuestion, wrongValue } from './values';
import { answerText, ASK_WORDS, askText, optionsOf } from './words';

/** One line of a model as plain words: no links, no pictures, no numbers of records, no signs that hide or turn around what is read. */
const line = (text: string) => plainWords(normalized(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\b[a-z][a-z0-9+.-]*:\/\/|\bwww\./gi, '').replace(/ ?\[\d{1,3}\](?![([:])/g, '')).replace(/\s+/g, ' ').trim();
const words = (most: number) => z.string().max(most * 8).transform(line).pipe(z.string().min(1).max(most));
const same = (text: string) => normalized(text).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The card has these two choices itself, in the language of the page. */
const OWN = new Set(LOCALES.flatMap((locale) => [ASK_WORDS[locale].other, ASK_WORDS[locale].decide].map(same)));

const askedSchema = z.object({
  kind: z.enum(ASK_KINDS),
  question: words(ASK_LIMITS.question),
  options: z.array(z.object({ label: words(ASK_LIMITS.label), note: words(ASK_LIMITS.note).optional().catch(undefined) })).max(ASK_LIMITS.options.max).transform((all) => all.filter(({ label }) => !OWN.has(same(label)))).optional(),
  recommended: z.array(z.union([z.string().max(1_000), z.number()]).transform(String)).max(ASK_LIMITS.options.max).optional().catch(undefined),
  min: z.unknown().optional(), max: z.unknown().optional(), step: z.unknown().optional(), unit: words(ASK_LIMITS.unit).optional().catch(undefined),
}).transform(({ kind, question, options = [], recommended = [], ...value }, context): AskQuestion => {
  if (asksValue(kind)) return { question, ...valueQuestion(kind, { ...value, recommended }) };
  const best = new Set(recommended.map((text) => same(line(text))));
  // A yes is never recommended: it could be read as one to an action.
  if (kind === 'text' || kind === 'yes_no') return { kind, question };
  const labels = new Set(options.map(({ label }) => same(label) || label));
  if (options.length < ASK_LIMITS.options.min || labels.size < options.length) context.addIssue({ code: 'custom', message: 'options' });
  // One choice has one recommendation. With more, the model did not decide.
  const marked = options.map(({ label }) => best.has(same(label)));
  const count = marked.filter(Boolean).length;
  const show = count > 0 && count < options.length && (kind === 'multiple' || count === 1);
  return { kind, question, options: options.map(({ label, note }, at) => ({ label, ...(note && { note }), ...(show && marked[at] && { recommended: true as const }) })) };
});
const callSchema = z.object({ language: z.unknown().optional(), questions: z.array(askedSchema).min(1).max(ASK_LIMITS.questions), guided: z.boolean().optional().catch(undefined) });

/** The longest message that choices alone can make of a card. */
const longest = (questions: AskQuestion[]) => Math.max(...LOCALES.map((locale) => answerText({ questions },
  questions.map((item): AskPick => {
    // oxlint-disable-next-line no-loss-of-precision -- Only the length of the longest number counts.
    if (asksValue(item.kind)) return asksDays(item.kind) ? { value: '2026-09-30', until: '2026-12-27' } : { value: -123456789012.123456 };
    const lengths = optionsOf(item, locale).map(({ label }, at) => ({ at, length: label.length })).sort((a, b) => b.length - a.length);
    return { picked: (item.kind === 'multiple' ? lengths : lengths.slice(0, 1)).map(({ at }) => at) };
  }), locale).length));

/** What can still be read of a call that makes no card, as a question in plain text. */
function readable(input: unknown) {
  const { questions } = (input ?? {}) as { questions?: unknown };
  const text = (value: unknown, most: number) => typeof value === 'string' ? line(value.slice(0, most * 8)).slice(0, most) : '';
  const items = (Array.isArray(questions) ? questions : []).slice(0, ASK_LIMITS.questions).flatMap((item: { question?: unknown; options?: unknown } | null) => {
    const question = text(item?.question, 600);
    if (!question) return [];
    const options = (Array.isArray(item?.options) ? item.options : []).slice(0, 20).flatMap((option: { label?: unknown } | null) => text(option?.label ?? option, 200) || []);
    return [{ kind: 'single' as const, question, options: options.map((label) => ({ label })) }];
  });
  return items.length ? items : undefined;
}

export type Asked =
  | { state: 'card'; questions: AskQuestion[] }
  /** The call was faulty. The person still gets the question, to answer in words. */
  | { state: 'text'; questions: AskQuestion[] }
  /** No question for the person: the model goes on without. */
  | { state: 'refused'; why: 'secret' | 'again' | 'row' | 'empty' };

/** What the check needs of a message. */
export type AskedTurn = Pick<ChatTurn, 'activity'>;
/** Whether the person's next message comes right after a card. */
const cardOn = (turn: AskedTurn | undefined) => Boolean(cardOf(turn?.activity?.ask));

/**
 * Lumen's own check of a call. Whatever library handed it over, nothing else makes a card, and no text of a record, a file or
 * an answer is ever read as a call. `turns` is the chat before the message that is being answered.
 */
export function checkAsk(input: unknown, turns: readonly AskedTurn[]): Asked {
  let raw: string;
  try { raw = JSON.stringify(input) ?? ''; } catch { raw = ''; }
  if (redactStoredText(raw) !== raw) return { state: 'refused', why: 'secret' };
  const found = callSchema.safeParse(input);
  const questions = found.success ? found.data.questions : readable(input);
  if (!questions) return { state: 'refused', why: 'empty' };
  // A key that was cut up by signs in the call is whole again here.
  const shown = JSON.stringify(questions);
  if (redactStoredText(shown) !== shown) return { state: 'refused', why: 'secret' };
  const before = new Set(turns.flatMap((turn) => cardOf(turn.activity?.ask)?.questions.map(({ question }) => same(question)) ?? []));
  const now = questions.map(({ question }) => same(question));
  if (now.some((question) => before.has(question))) return { state: 'refused', why: 'again' };
  // One card, and then work. More only for somebody who asked to be led through something.
  const row = turns.length - 1 - turns.findLastIndex((turn) => !cardOn(turn));
  if (row > 0 && (!found.success || !found.data.guided || row >= ASK_LIMITS.row)) return { state: 'refused', why: 'row' };
  if (found.success && new Set(now).size === now.length && longest(questions) <= ASK_LIMITS.chosen) return { state: 'card', questions };
  return { state: 'text', questions };
}

/** What is stored of it: the answer in plain text, and the card. */
export function asking(before: string, asked: Extract<Asked, { questions: AskQuestion[] }>, locale: Locale): { answer: string; ask?: AskCard } {
  const text = askText(asked.questions, locale);
  // A long answer is cut at its end, where the questions stand.
  const lead = before.trim().slice(0, ANSWER_CHARS - text.length - 2).trimEnd();
  return { answer: lead ? `${lead}\n\n${text}` : text, ...(asked.state === 'card' && { ask: { questions: asked.questions, tail: text.length } }) };
}

/** The answers of a card as the page sends them. The words of the message are checked against them. */
export const picksSchema = z.array(z.strictObject({
  picked: z.array(z.int().min(0).max(ASK_LIMITS.options.max - 1)).min(1).max(ASK_LIMITS.options.max).optional(),
  value: z.union([z.number(), z.string().max(10)]).optional(),
  until: z.string().max(10).optional(),
  text: z.string().trim().min(1).max(ANSWER_LIMIT).optional(),
})).min(1).max(ASK_LIMITS.questions);

/**
 * The answers to store with a message: only when the message before it holds that card, every choice is one of its own, and
 * the message says exactly what was chosen, in the language the page had then. The caller leaves out a card that takes no answer.
 */
export function checkPicks(picks: readonly AskPick[], turn: ChatTurn | undefined, message: string): AskPick[] {
  const card = cardOf(turn?.activity?.ask);
  if (!card) throw new LumenError('chat_ask_closed', 409);
  const fits = picks.length === card.questions.length && picks.every(({ picked = [], text, ...value }, at) => {
    const item = card.questions[at]!;
    if (value.value !== undefined || value.until !== undefined) return !picked.length && !text && !wrongValue(item, value);
    const several = item.kind === 'multiple';
    return new Set(picked).size === picked.length && picked.every((place) => place < optionsOf(item, 'en').length)
      && (several || picked.length + (text ? 1 : 0) <= 1);
  });
  if (!fits || !LOCALES.some((locale) => answerText(card, picks, locale) === message)) throw new LumenError('invalid_request');
  return picks.map(({ picked, value, until, text }) => ({ ...(picked && { picked }), ...(value !== undefined && { value }), ...(until !== undefined && { until }), ...(text && { text: redactStoredText(text) }) }));
}
