import { app } from 'electron';
import type { LanguageChoice } from '../shared/theme/look.ts';
import { languageOf, type Strings, stringsFor } from './strings.ts';

let chosen: 'en' | 'vi' | null = null;
const listeners = new Set<() => void>();

/** The language in effect: the chosen one, or the one of this computer. */
export const appLocale = (): string => chosen ?? app.getLocale();
export const appLanguage = () => languageOf(appLocale());

/** Tells everybody who shows words, if it is another language now. */
export function useLanguage(choice: LanguageChoice | null): void {
  const next = choice === 'en' || choice === 'vi' ? choice : null;
  if (next === chosen) return;
  const before = appLanguage();
  chosen = next;
  if (appLanguage() !== before) for (const run of [...listeners]) run();
}

export function onLanguage(run: () => void): () => void {
  listeners.add(run);
  return () => void listeners.delete(run);
}

/** Each word is read when it is shown, so it is always in the language of now. */
export const appText = Object.defineProperties(
  {},
  Object.fromEntries(
    Object.keys(stringsFor('en')).map((name) => [
      name,
      {
        enumerable: true,
        get: () => stringsFor(appLocale())[name as keyof Strings],
      },
    ])
  )
) as Strings;
