import { LOCAL_SPEECH, SPEECH_MODELS, type SpeechModelId } from '../voice/local-catalog';
import { SPOKEN_LANGUAGES, type SpokenLanguage, TALK_STYLES, type TalkStyle, TRANSCRIPT_STYLES, type TranscriptStyle, type VoiceName, VOICES } from '../voice/types';
import { readPreference, writePreference } from './preferences';

/** Where dictation runs: Google's model, or a model on this computer. */
export const DICTATION = [...SPEECH_MODELS.map((model) => model.id), 'cloud'] as const;
export type Dictation = 'cloud' | SpeechModelId;

export interface VoicePreferences {
  dictation: Dictation;
  voice: VoiceName;
  style: TranscriptStyle;
  language: SpokenLanguage;
  talk: TalkStyle;
}

const KEYS = { dictation: 'lumen.voice.dictation', voice: 'lumen.voice.name', style: 'lumen.voice.style', language: 'lumen.voice.language', talk: 'lumen.voice.talk' } as const;

/** Kept in this browser. Consent is never kept: it is asked for each recording and talk. */
export function voicePreferences(): VoicePreferences {
  const pick = <T extends string>(values: readonly T[], key: string) => {
    const stored = readPreference(key);
    return values.find((value) => value === stored) ?? values[0]!;
  };
  const stored = readPreference(KEYS.dictation);
  // On this Mac, where that is offered, unless Google was chosen. A local model that this version does not offer stays a local choice.
  const dictation = DICTATION.find((value) => value === stored) ?? (LOCAL_SPEECH ? SPEECH_MODELS[0].id : 'cloud');
  return { dictation, voice: pick(VOICES, KEYS.voice), style: pick(TRANSCRIPT_STYLES, KEYS.style), language: pick(SPOKEN_LANGUAGES, KEYS.language), talk: pick(TALK_STYLES, KEYS.talk) };
}

export function saveVoicePreferences(change: Partial<VoicePreferences>) {
  for (const [key, value] of Object.entries(change)) writePreference(KEYS[key as keyof VoicePreferences], value);
  return voicePreferences();
}

const NOTED = 'lumen.voice.micNoted';
/** True once, the first time Dictate or Talk starts in the Mac app: what to do with the permission afterwards. */
export function microphoneNote() {
  if (!('lumenMicrophone' in window) || readPreference(NOTED) === 'true') return false;
  writePreference(NOTED, 'true');
  return true;
}
