import { toWords } from './words';

/** Check the complete stored value, including any escaping, before autosave. */
export function formText(text: string, max: number, exact = false) {
  if (text.length > max) return null;
  const words = exact ? text : toWords(text);
  return words.length <= max ? words : null;
}

export const ANSWER_LIMIT = 16_000;
