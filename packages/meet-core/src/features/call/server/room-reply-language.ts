import {
  type MeetReplyLanguage,
  meetReplyLanguage,
} from '@tuturuuu/ai/meetings/chat-language';
import { meetRoomTextLocale } from '@tuturuuu/realtime/meet';

/**
 * The language room Mira replies in: a proactive answer's own language
 * setting, then the room language the host set, then the language the
 * conversation and question are in, then the asker's UI locale.
 */
export function roomReplyLanguage(
  context: {
    chat: ReadonlyArray<{ body: string; assistant?: boolean }>;
    prompt: string;
    proactive?: { language: string };
    roomLanguage?: string;
  },
  locale?: string
): MeetReplyLanguage | undefined {
  const fixed = context.proactive?.language;
  if (fixed === 'vi') return 'Vietnamese';
  if (fixed === 'en') return 'English';
  const room = meetRoomTextLocale(context.roomLanguage);
  if (room === 'vi') return 'Vietnamese';
  if (room === 'en') return 'English';
  return meetReplyLanguage(context.chat, context.prompt, locale);
}
