import type { Language, StringKey } from '../l10n/strings';

/** Tuturuuu's public pages; Vietnamese has its own address. */
export const legalLinks = [
  { id: 'privacy', label: 'privacyPolicy', path: '/privacy' },
  { id: 'terms', label: 'termsOfUse', path: '/terms' },
] as const satisfies readonly { id: string; label: StringKey; path: string }[];

export const legalUrl = (path: string, language: Language) =>
  `https://tuturuuu.com${language === 'vi' ? '/vi' : ''}${path}`;
