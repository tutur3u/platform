import type { BenchmarkResult } from './format';
import type { Marks } from './paired';

/** For the runs published before a result held its marks itself. Taken from their saved answers, in the order of the questions' ids. */
export const EARLIER_MARKS: Readonly<Record<string, Marks>> = {
  '2026-12-23-gpt-6-luna-en-e6dce0': '0111101111111101111111111111111110111110',
  '2026-12-23-gpt-6-luna-vi-891f3c': '0111001111111011111111111111111101111111',
  '2026-12-23-claude-haiku-5-5-en-30f933': '0111111111111011111111111111100110011111',
  '2026-12-23-claude-haiku-5-5-vi-45f6b1': '0100101101101111111111100111001001110111',
  '2026-12-23-gemini-3-8-flash-en-7f9f62': '1111111111111111111111111111111111111111',
  '2026-12-23-gemini-3-8-flash-vi-bbf57f': '1111111111111111111101111111111111111111',
};

export const marksOf = ({ id, marks }: Pick<BenchmarkResult, 'id' | 'marks'>): Marks | undefined => marks ?? (Object.hasOwn(EARLIER_MARKS, id) ? EARLIER_MARKS[id] : undefined);
