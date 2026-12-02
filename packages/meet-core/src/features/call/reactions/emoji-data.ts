import { toReactionEmoji } from '@tuturuuu/realtime/meet';
import type { EmojiData, EmojiDataResolver } from 'frimousse';

type CompactEmoji = {
  label: string;
  unicode: string;
  group?: number;
  order?: number;
  tags?: string[];
  skins?: { unicode: string }[];
};
type Messages = {
  groups: { key: string; message: string; order: number }[];
  skinTones: { key: string; message: string }[];
};

const TONES = [
  'light',
  'medium-light',
  'medium',
  'medium-dark',
  'dark',
] as const;
const COMPONENT_GROUP = 'component';

const sentence = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

async function load(locale: 'en' | 'vi') {
  // Bundled with the app, in a chunk that loads only when the picker opens,
  // so choosing an emoji never calls a third-party host.
  const [emojis, messages] =
    locale === 'vi'
      ? await Promise.all([
          import('emojibase-data/vi/compact.json'),
          import('emojibase-data/vi/messages.json'),
        ])
      : await Promise.all([
          import('emojibase-data/en/compact.json'),
          import('emojibase-data/en/messages.json'),
        ]);
  return {
    emojis: emojis.default as CompactEmoji[],
    messages: messages.default as Messages,
  };
}

type PickerEmoji = EmojiData['emojis'][number];

/**
 * One picker entry in the form rooms accept. Emojibase writes some emoji with
 * an extra variation selector, so each value is brought to its RGI form; an
 * emoji this runtime cannot check (newer than its Unicode data) is left out,
 * and skin tones show only when all five can be sent.
 */
function pickerEmoji(emoji: CompactEmoji): PickerEmoji | null {
  const value = toReactionEmoji(emoji.unicode);
  if (!value) return null;
  const tones =
    emoji.skins?.length === TONES.length
      ? emoji.skins.map((skin) => toReactionEmoji(skin.unicode))
      : [];
  return {
    emoji: value,
    category: emoji.group ?? 0,
    label: sentence(emoji.label),
    version: 0,
    tags: emoji.tags ?? [],
    skins:
      tones.length === TONES.length && tones.every(Boolean)
        ? (Object.fromEntries(
            TONES.map((tone, index) => [tone, tones[index]])
          ) as EmojiData['skinTones'])
        : undefined,
  };
}

/**
 * Emoji data for the custom reaction picker, from the bundled Emojibase set in
 * English or Vietnamese. Skin tones come from each emoji's five single-tone
 * variants; emoji with mixed tones keep their default form.
 */
export const resolveReactionEmojiData: EmojiDataResolver = async (
  locale
): Promise<EmojiData> => {
  const language = locale === 'vi' ? 'vi' : 'en';
  const { emojis, messages } = await load(language);
  const categories = messages.groups
    .filter((group) => group.key !== COMPONENT_GROUP)
    .map((group) => ({ index: group.order, label: sentence(group.message) }));
  const shown = new Set(categories.map((category) => category.index));
  return {
    locale: language,
    categories,
    skinTones: Object.fromEntries(
      TONES.map((tone) => [
        tone,
        sentence(
          messages.skinTones.find((entry) => entry.key === tone)?.message ??
            tone
        ),
      ])
    ) as EmojiData['skinTones'],
    emojis: emojis
      .filter((emoji) => emoji.group !== undefined && shown.has(emoji.group))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .flatMap((emoji) => pickerEmoji(emoji) ?? []),
  };
};
