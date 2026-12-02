import {
  DEFAULT_MEET_ASSISTANT_LANGUAGE,
  type MeetAssistantLanguage,
  meetAssistantLanguageName,
  meetAssistantLanguageSchema,
} from '@tuturuuu/realtime/meet';

/** Sessions saved before the language setting existed keep English. */
export function liveSessionLanguage(value: unknown): MeetAssistantLanguage {
  const parsed = meetAssistantLanguageSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_MEET_ASSISTANT_LANGUAGE;
}

/**
 * Native-audio Live models pick their speech language from context and reject
 * an explicit `speechConfig.languageCode`, so the meeting language must be an
 * unambiguous instruction. Without it, mixed-room audio was free to drift into
 * another language and transcribe Vietnamese speech as English nonsense.
 */
export function liveLanguageInstruction(language: MeetAssistantLanguage) {
  const name = meetAssistantLanguageName(language);
  return `Meeting language: ${name} (${language}). Expect participants to speak ${name}. Listen in ${name}, and always speak and respond in ${name}, including greetings, summaries and tool explanations. RESPOND IN ${name.toUpperCase()}. YOU MUST RESPOND UNMISTAKABLY IN ${name.toUpperCase()}. Switch to another language only when a participant explicitly asks you to, and return to ${name} afterwards. If speech is unclear, ask briefly in ${name} for it to be repeated instead of guessing.`;
}

/** BCP-47 hints keep input and output transcripts in the meeting language. */
export function liveTranscriptionConfig(language: MeetAssistantLanguage) {
  return { languageCodes: [language] };
}

/** The requester's UI locale from the `NEXT_LOCALE` cookie, if set. */
export function requestLocale(request: Request) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === 'NEXT_LOCALE' && value && /^[A-Za-z_-]{2,35}$/.test(value))
      return value;
  }
  return undefined;
}
