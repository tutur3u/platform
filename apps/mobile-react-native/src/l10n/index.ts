import { en, type MessageKey, type Messages } from './en';
import {
  formatMessage,
  resolvePluralCategory,
  type DateTimeFormatStyle,
  type FormatterLocale,
  type MessageParams,
  type MessageValue,
  type NumberFormatStyle,
  type PluralCategory,
} from './formatter';
import { vi } from './vi';

export type Locale = FormatterLocale;
export type {
  DateTimeFormatStyle,
  MessageKey,
  MessageParams,
  Messages,
  MessageValue,
  NumberFormatStyle,
  PluralCategory,
};
export { en, formatMessage, resolvePluralCategory, vi };

type AssertExactKeys<
  A extends Record<string, string>,
  B extends Record<keyof A, string>,
> = keyof B extends keyof A ? true : never;

const _parityEnVi: AssertExactKeys<typeof en, typeof vi> = true;
const _parityViEn: AssertExactKeys<typeof vi, typeof en> = true;
void _parityEnVi;
void _parityViEn;

const bundles: Record<Locale, Messages> = { en, vi };

export function getMessages(locale: Locale = 'en'): Messages {
  return bundles[locale];
}
