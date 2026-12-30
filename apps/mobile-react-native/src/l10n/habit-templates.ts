import { enHabitTemplates } from './en/habit-templates';
import type { Locale } from './index';
import { viHabitTemplates } from './vi/habit-templates';

/**
 * Words for the habit templates. They become the person's own habit, so they
 * are written once in the language the person uses.
 */
export interface HabitTemplateTexts {
  /** By template ID. */
  readonly templates: Readonly<
    Record<string, { readonly name: string; readonly description: string }>
  >;
  /** By the English label. */
  readonly fields: Readonly<Record<string, string>>;
  /** By the English unit; the others are the same everywhere. */
  readonly units: Readonly<Record<string, string>>;
}

export const habitTemplateTexts: Record<Locale, HabitTemplateTexts> = {
  en: enHabitTemplates,
  vi: viHabitTemplates,
};
