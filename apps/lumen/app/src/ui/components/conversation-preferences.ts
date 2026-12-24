import { useSyncExternalStore } from 'react';
import { preferenceKey, readPreference, writePreference } from '../preferences';

const KEY = 'lumen.conversation';

/** Where a long message folds, in pixels: `comfortable` at about a screen, so an answer that can be read at once stays open. `full` never folds. */
export const FOLD_HEIGHT = { compact: 240, comfortable: 880, full: undefined } as const;
export type LongReplies = keyof typeof FOLD_HEIGHT;
export const TEXT_SIZES = ['default', 'large'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export interface ConversationPreferences {
  opening: 'new' | 'last';
  longReplies: LongReplies;
  textSize: TextSize;
  /** The system's reduced motion setting wins over this one. */
  animations: boolean;
  /** Notes when each reply was first seen, in this browser only. */
  viewedTimes: boolean;
}

export const CONVERSATION_DEFAULTS: ConversationPreferences = {
  opening: 'new', longReplies: 'comfortable', textSize: 'default', animations: true, viewedTimes: true,
};

/** Reads stored choices, replacing anything missing or unknown with its default. */
export function parseConversationPreferences(stored: string | null): ConversationPreferences {
  let value: Partial<Record<keyof ConversationPreferences, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(stored ?? '{}');
    if (parsed && typeof parsed === 'object') value = parsed;
  } catch {
    // Unreadable storage counts as nothing chosen.
  }
  const defaults = CONVERSATION_DEFAULTS;
  return {
    opening: value.opening === 'last' ? 'last' : 'new',
    longReplies: value.longReplies === 'compact' || value.longReplies === 'full' ? value.longReplies : defaults.longReplies,
    textSize: value.textSize === 'large' ? 'large' : defaults.textSize,
    animations: typeof value.animations === 'boolean' ? value.animations : defaults.animations,
    viewedTimes: typeof value.viewedTimes === 'boolean' ? value.viewedTimes : defaults.viewedTimes,
  };
}

const listeners = new Set<() => void>();
let current: ConversationPreferences | undefined;

export const conversationPreferences = () => (current ??= parseConversationPreferences(readPreference(KEY)));

// Routing also reads this preference while Chat and Settings are unmounted.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== preferenceKey(KEY) && event.key !== null) return;
    current = undefined;
    for (const listener of listeners) listener();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setConversationPreferences(change: Partial<ConversationPreferences>) {
  current = { ...conversationPreferences(), ...change };
  writePreference(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}

export const useConversationPreferences = () => useSyncExternalStore(subscribe, conversationPreferences);

/** Smooth unless the setting for conversations, Lumen's own reduced motion or the system's asks for none. */
export const scrollBehavior = (): ScrollBehavior =>
  conversationPreferences().animations && !document.documentElement.classList.contains('reduce-motion') && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto';
