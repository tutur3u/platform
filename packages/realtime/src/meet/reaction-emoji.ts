import { z } from 'zod';

/**
 * The longest custom reaction, in UTF-16 code units. The longest RGI emoji
 * (a family or a subdivision flag) is well under this, so the cap only bounds
 * what the matcher reads.
 */
export const MEET_REACTION_EMOJI_MAX_LENGTH = 32;

// Exactly one RGI emoji sequence: a pictograph with its variation selector,
// skin tone, keycap, flag or ZWJ sequence. Built at runtime because the `v`
// flag needs an ES2024 target.
const rgiEmoji = (() => {
  try {
    return new RegExp('^\\p{RGI_Emoji}$', 'v');
  } catch {
    return null;
  }
})();

/**
 * Whether this runtime can check custom reactions. Runtimes without RGI emoji
 * matching neither send nor show them, rather than trust a looser check.
 */
export const MEET_REACTION_EMOJI_SUPPORTED = rgiEmoji !== null;

/**
 * Whether `value` is one RGI emoji and nothing else: no text, spaces, markup
 * or a second emoji. Rooms check custom reactions with this before
 * broadcasting them, and clients check again before showing one.
 */
export function isSingleEmoji(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MEET_REACTION_EMOJI_MAX_LENGTH &&
    !!rgiEmoji?.test(value)
  );
}

/**
 * The RGI form of an emoji that data sets may write with extra variation
 * selectors (Emojibase writes a thumbs up as U+1F44D U+FE0F), or null when
 * there is none. Only selectors are removed, so the result is still the same
 * single emoji.
 */
export function toReactionEmoji(value: string): string | null {
  for (const candidate of [
    value,
    value.replace(/️$/u, ''),
    value.replaceAll('️', ''),
  ])
    if (isSingleEmoji(candidate)) return candidate;
  return null;
}

export const meetReactionEmojiSchema = z
  .string()
  .max(MEET_REACTION_EMOJI_MAX_LENGTH)
  .refine(isSingleEmoji, 'Expected a single emoji');
