/** Recent texts that were typed key by key from an empty field. Kept in memory only. */
const texts = new Set<string>();
const MOST = 50;
/** What a keyboard does, with composed letters and corrected words. Everything else can bring in somebody else's text. */
const KEYS = /^(?:insertText|insertCompositionText|insertFromComposition|insertReplacementText|insertLineBreak|insertParagraph|delete\w+)$/;

/** Follows a field: `after` counts as typed when the change came from the keyboard and `before` was typed too. */
export function followTyping(before: string, after: string, inputType: string | undefined) {
  // Undo can bring back a pasted text, but not into a text that never had one.
  const typed = (!before || texts.has(before)) && (KEYS.test(inputType ?? '') || (Boolean(before) && /^history/.test(inputType ?? '')));
  texts.delete(before);
  if (!typed || !after) return;
  texts.add(after);
  if (texts.size > MOST) texts.delete(texts.values().next().value!);
}

/** Puts words that were written elsewhere behind those of a field. Together they count as typed when both were. */
export function addWritten(before: string, words: string) {
  const after = before && !/\s$/.test(before) ? `${before} ${words.trimStart()}` : before + words;
  followTyping(before, after, wasTyped(words) ? 'insertText' : undefined);
  return after;
}

/** The words of a dictation that were put into the field, where they can be read before anything is sent. They are the person's own, like typed ones. */
export function followSpeech(before: string, after: string) { followTyping(before, after, 'insertText'); }

/** Whether a person typed or dictated exactly this. A text that is not known counts as not typed. */
export const wasTyped = (text: string) => [...texts].some((each) => each.trim() === text.trim());
