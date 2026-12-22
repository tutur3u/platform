import { SPOKEN_LANGUAGES, type SpokenLanguage, TRANSCRIPT_STYLES, type TranscriptStyle, type VoiceName, VOICES } from '../voice/types';
import { readPreference, writePreference } from './preferences';

export interface VoicePreferences {
  voice: VoiceName;
  style: TranscriptStyle;
  language: SpokenLanguage;
}

const KEYS = { voice: 'lumen.voice.name', style: 'lumen.voice.style', language: 'lumen.voice.language' } as const;

/** Kept in this browser. Consent is never kept: it is asked for each recording and talk. */
export function voicePreferences(): VoicePreferences {
  const pick = <T extends string>(values: readonly T[], key: string) => {
    const stored = readPreference(key);
    return values.find((value) => value === stored) ?? values[0]!;
  };
  return { voice: pick(VOICES, KEYS.voice), style: pick(TRANSCRIPT_STYLES, KEYS.style), language: pick(SPOKEN_LANGUAGES, KEYS.language) };
}

export function saveVoicePreferences(change: Partial<VoicePreferences>) {
  for (const [key, value] of Object.entries(change)) writePreference(KEYS[key as keyof VoicePreferences], value);
  return voicePreferences();
}
