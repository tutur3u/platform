import { useLocale } from 'next-intl';
import type { KeyboardEvent } from 'react';

/** True while the key belongs to an input method that is composing a word. */
export function isComposingKey(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/** Day and short month in the language of the page. */
export function useShortDateLabel() {
  const language = useLocale() === 'vi' ? 'vi' : 'en-US';
  return (date: Date) =>
    date.toLocaleDateString(language, { month: 'short', day: 'numeric' });
}
