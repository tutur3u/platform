import { isSingleEmoji } from '@tuturuuu/realtime/meet';

const KEY = 'meet:recent-reaction-emoji';
export const RECENT_REACTION_LIMIT = 3;

/**
 * The custom emoji this browser sent most recently, newest first. Storage can
 * be missing, blocked or edited by hand, so every read is re-checked and any
 * failure reads as an empty list.
 */
export function readRecentReactionEmoji(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSingleEmoji).slice(0, RECENT_REACTION_LIMIT);
  } catch {
    return [];
  }
}

/** Puts `emoji` first in the recent list and returns the new list. */
export function rememberRecentReactionEmoji(emoji: string): string[] {
  const next = [
    emoji,
    ...readRecentReactionEmoji().filter((entry) => entry !== emoji),
  ].slice(0, RECENT_REACTION_LIMIT);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The list still applies for the rest of this call.
  }
  return next;
}
