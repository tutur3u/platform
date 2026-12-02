import { z } from 'zod';

/**
 * Meeting languages Mira can listen, speak and respond in. Codes are BCP-47
 * tags from the Gemini Live supported-language list. Native-audio Live models
 * choose speech language themselves, so the code is applied through the system
 * instruction and transcription hints rather than `speechConfig.languageCode`.
 */
export const MEET_ASSISTANT_LANGUAGES = [
  { code: 'en-US', name: 'English' },
  { code: 'vi-VN', name: 'Vietnamese' },
  { code: 'cmn-CN', name: 'Mandarin Chinese' },
  { code: 'ja-JP', name: 'Japanese' },
  { code: 'ko-KR', name: 'Korean' },
  { code: 'th-TH', name: 'Thai' },
  { code: 'id-ID', name: 'Indonesian' },
  { code: 'hi-IN', name: 'Hindi' },
  { code: 'fr-FR', name: 'French' },
  { code: 'de-DE', name: 'German' },
  { code: 'es-ES', name: 'Spanish' },
  { code: 'it-IT', name: 'Italian' },
  { code: 'pt-BR', name: 'Portuguese (Brazil)' },
  { code: 'ru-RU', name: 'Russian' },
] as const;

export type MeetAssistantLanguage =
  (typeof MEET_ASSISTANT_LANGUAGES)[number]['code'];

export const meetAssistantLanguageSchema = z.enum(
  MEET_ASSISTANT_LANGUAGES.map(({ code }) => code) as [
    MeetAssistantLanguage,
    ...MeetAssistantLanguage[],
  ]
);

export const DEFAULT_MEET_ASSISTANT_LANGUAGE: MeetAssistantLanguage = 'en-US';

/** Maps an app UI locale (for example `vi` or `en-GB`) to a meeting language. */
export function meetAssistantLanguageFromLocale(
  locale: string | null | undefined
): MeetAssistantLanguage {
  const primary = locale?.trim().toLowerCase().split(/[-_]/)[0];
  if (!primary) return DEFAULT_MEET_ASSISTANT_LANGUAGE;
  if (primary === 'zh') return 'cmn-CN';
  return (
    MEET_ASSISTANT_LANGUAGES.find(
      ({ code }) => code.split('-')[0]?.toLowerCase() === primary
    )?.code ?? DEFAULT_MEET_ASSISTANT_LANGUAGE
  );
}

/** The explicit room setting wins; otherwise fall back to the starter's locale. */
export function resolveMeetAssistantLanguage(
  setting: unknown,
  fallbackLocale?: string | null
): MeetAssistantLanguage {
  const parsed = meetAssistantLanguageSchema.safeParse(setting);
  return parsed.success
    ? parsed.data
    : meetAssistantLanguageFromLocale(fallbackLocale);
}

export function meetAssistantLanguageName(code: MeetAssistantLanguage) {
  return (
    MEET_ASSISTANT_LANGUAGES.find((language) => language.code === code)?.name ??
    'English'
  );
}
