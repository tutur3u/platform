import { isSingleEmoji } from '@tuturuuu/realtime/meet';
import type { Locale } from 'frimousse';
import { describe, expect, it } from 'vitest';
import { resolveReactionEmojiData } from './emoji-data';

const THUMBS_UP = '\u{1F44D}';
const NEUTRAL_FACE = '\u{1F610}';

describe.each(['en', 'vi'] as const)('the %s picker data', (locale) => {
  it('offers only emoji the room accepts, skin tones included', async () => {
    const data = await resolveReactionEmojiData(locale as Locale);
    const values = data.emojis.flatMap((entry) => [
      entry.emoji,
      ...Object.values(entry.skins ?? {}),
    ]);
    expect(values.filter((value) => !isSingleEmoji(value))).toEqual([]);
    // Emojibase writes these with an extra selector; they must still be sent.
    const emoji = new Set(data.emojis.map((entry) => entry.emoji));
    expect(emoji.has(THUMBS_UP)).toBe(true);
    expect(emoji.has(NEUTRAL_FACE)).toBe(true);
    expect(
      data.emojis.find((entry) => entry.emoji === THUMBS_UP)?.skins
    ).toBeTruthy();
    // Only emoji newer than this runtime's Unicode data are left out.
    expect(data.emojis.length).toBeGreaterThan(1800);
  });
});
