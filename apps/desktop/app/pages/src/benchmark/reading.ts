import type { BenchmarkResult } from './format';

/**
 * Every wrong answer of these runs was read and sorted by one written rule, the same for
 * every model. It never changes a score.
 *
 * - Right form: the reply holds only the asked answer.
 * - Right result: the asked answer is clearly there, and nothing in the reply contradicts it. Where the notes do
 *   not hold the answer, any other way of saying so counts.
 *
 * Kept is how many wrong answers of a run had the right result in the wrong form. All its other wrong answers
 * had a wrong result. Which answers they were stays private, as some are to private questions.
 */
export const RIGHT_RESULT_WRONG_FORM: Readonly<Record<string, number>> = {
  '2026-12-23-gpt-6-luna-en-e6dce0': 0,
  '2026-12-23-gpt-6-luna-vi-891f3c': 0,
  '2026-12-23-claude-haiku-5-5-en-30f933': 1,
  '2026-12-23-claude-haiku-5-5-vi-45f6b1': 5,
  '2026-12-23-gemini-3-8-flash-en-7f9f62': 0,
  '2026-12-23-gemini-3-8-flash-vi-bbf57f': 1,
  '2026-12-24-gpt-6-luna-en-492817': 0,
  '2026-12-24-gpt-6-luna-vi-f64ab1': 0,
  '2026-12-24-claude-haiku-5-5-en-261770': 1,
  '2026-12-24-claude-haiku-5-5-vi-675b6b': 0,
};

/** How the wrong answers of a run divide. Undefined when nobody has sorted them, or there are none. */
export function wrongKinds({ id, wrong }: Pick<BenchmarkResult, 'id' | 'wrong'>, sorted = RIGHT_RESULT_WRONG_FORM) {
  const form = Object.hasOwn(sorted, id) ? sorted[id] : undefined;
  return form === undefined || !wrong ? undefined : { result: wrong - form, form };
}
