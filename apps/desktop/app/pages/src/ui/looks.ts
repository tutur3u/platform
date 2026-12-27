import { useSyncExternalStore } from 'react';
import type { useI18n } from './i18n';
import { TEXT_SIZES } from './reading';
import {
  BUILT_IN_LOOKS, chosenLook, currentLook, type Look, lookVersion, type NamedLook, resolvedTheme, savedLooks, watchLook,
} from './theme';

type Translate = ReturnType<typeof useI18n>['t'];

/** Every look to choose from: the built-in ones, then the person's own. */
export const allLooks = (saved = savedLooks()): readonly NamedLook[] => [...BUILT_IN_LOOKS, ...saved];

export const lookName = (t: Translate, look: NamedLook) =>
  look.name ?? t(`look.${look.id as (typeof BUILT_IN_LOOKS)[number]['id']}`);

/** What is on the page now, wherever it was changed. */
export function useLooks() {
  useSyncExternalStore(watchLook, lookVersion);
  const now = currentLook();
  const saved = savedLooks();
  return { now, mode: resolvedTheme(now.theme), saved, looks: allLooks(saved), ...chosenLook(now, saved) };
}

/** The mode and text size a look was made with, where they are more than the usual and not already in effect. */
export function lookExtras({ theme, textSize }: NamedLook, now: Look): Partial<Pick<Look, 'theme' | 'textSize'>> {
  return {
    ...(theme && theme !== 'system' && theme !== now.theme && { theme }),
    ...(textSize && textSize !== TEXT_SIZES[0] && textSize !== now.textSize && { textSize }),
  };
}
