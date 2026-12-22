/** Shared by the server and the page. Nothing here reaches a key or the network. */
export const LIVE_MODEL = 'gemini-4-live';
export const TRANSCRIBE_MODEL = 'gemini-transcribe-1';

/** Gemini Live takes and returns raw 16-bit little-endian mono PCM at these rates. */
export const LIVE_INPUT_RATE = 16_000;
export const LIVE_OUTPUT_RATE = 24_000;

/** One connection to Gemini Live lasts about 10 minutes; Lumen ends a talk before that. */
export const LIVE_MAX_MS = 9 * 60_000;
/** The most audio one request of a live talk may carry: one second. */
export const LIVE_CHUNK_BYTES = LIVE_INPUT_RATE * 2;
/** The longest recording made in Lumen, and the largest audio file it sends. */
export const DICTATION_MAX_MS = 5 * 60_000;
export const TRANSCRIBE_MAX_BYTES = 15 * 1024 * 1024;

export const VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede'] as const;
export type VoiceName = (typeof VOICES)[number];

/** `smart` removes filler words and follows spoken corrections; `verbatim` keeps every word. */
export const TRANSCRIPT_STYLES = ['smart', 'verbatim'] as const;
export type TranscriptStyle = (typeof TRANSCRIPT_STYLES)[number];

export const SPOKEN_LANGUAGES = ['auto', 'en', 'vi'] as const;
export type SpokenLanguage = (typeof SPOKEN_LANGUAGES)[number];
export const LANGUAGE_CODES = { en: 'en-US', vi: 'vi-VN' } as const;

/** The audio types Gemini Transcribe accepts, by file extension. */
export const AUDIO_TYPES = {
  wav: 'audio/wav', mp3: 'audio/mp3', m4a: 'audio/m4a', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/opus', flac: 'audio/flac', webm: 'audio/webm', aif: 'audio/aiff', aiff: 'audio/aiff',
} as const;
export type AudioType = (typeof AUDIO_TYPES)[keyof typeof AUDIO_TYPES];

export const audioType = (name: string): AudioType | undefined => {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  return Object.hasOwn(AUDIO_TYPES, extension) ? AUDIO_TYPES[extension as keyof typeof AUDIO_TYPES] : undefined;
};

export type LiveEndReason = 'stopped' | 'limit' | 'idle' | 'closed';

export type LiveEvent =
  | { type: 'ready'; id: string; limitMs: number }
  /** Base64 PCM at `LIVE_OUTPUT_RATE`. */
  | { type: 'audio'; data: string }
  | { type: 'heard' | 'said'; text: string }
  /** The user spoke over the reply: drop what has not been played. */
  | { type: 'interrupted' }
  | { type: 'turn' }
  | { type: 'ping' }
  | { type: 'end'; reason: LiveEndReason }
  | { type: 'error'; code: string };
