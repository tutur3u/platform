/** Shared by the server and the page. Nothing here reaches a key or the network. */
export const LIVE_MODEL = 'gemini-live-1';
export const DUPLEX_MODEL = 'gemini-live-duplex-1';
/** `turns`: one speaks after the other. `natural`: Gemini also listens while it speaks. Google made that model for English. */
export const TALK_STYLES = ['turns', 'natural'] as const;
export type TalkStyle = (typeof TALK_STYLES)[number];
export const talkModel = (style: TalkStyle) => style === 'natural' ? DUPLEX_MODEL : LIVE_MODEL;
export const TRANSCRIBE_MODEL = 'gemini-transcribe-1';

/** Gemini Live takes and returns raw 16-bit little-endian mono PCM at these rates. */
export const LIVE_INPUT_RATE = 16_000;
export const LIVE_OUTPUT_RATE = 24_000;

/** Lumen's own limit. A talk costs money for as long as it runs. */
export const LIVE_MAX_MS = 30 * 60_000;
/** The most audio one request of a live talk may carry: one second. */
export const LIVE_CHUNK_BYTES = LIVE_INPUT_RATE * 2;
/** The longest recording Lumen sends to Google, and the largest audio file. A model on this Mac writes down any length. */
/** Seconds of one dictation with Google, while `voiceKeep` in switches.ts is off. */
export const SHORT_GOOGLE = 5 * 60;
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

/** `changed`: a record the talk had read was deleted, or its chat may read other records now. `silent`: nobody spoke for a while. `here`: nothing of the project may leave this Mac any more. */
export type LiveEndReason = 'stopped' | 'limit' | 'idle' | 'closed' | 'changed' | 'silent' | 'here';

export type LookupKind = 'search' | 'open' | 'due' | 'datasets' | 'page' | 'skill';
export interface LookupRecord { id: string; title: string; collectionId: string; linked: boolean }
/** One time Gemini asked Lumen for something, as the page shows it. */
export interface Lookup {
  id: number;
  /** The question it belongs to. */
  exchange: number;
  kind: LookupKind;
  /** The words it searched for, or the name of a skill. */
  words?: string;
  /** `stopped`: the person spoke over it, so Gemini got nothing. */
  state: 'running' | 'done' | 'none' | 'stopped' | 'failed';
  code?: string;
  /** What Lumen gave Gemini. */
  records: LookupRecord[];
}
/** How much of what one talk may look up is used. */
export interface LookupRoom { lookups: number; mostLookups: number; chars: number; mostChars: number }

export type LiveEvent =
  /** `records`: whether Gemini may look things up in this talk. */
  | { type: 'ready'; id: string; limitMs: number; records: boolean }
  /** Base64 PCM at `LIVE_OUTPUT_RATE`. */
  | { type: 'audio'; data: string }
  | { type: 'heard' | 'said'; exchange: number; text: string }
  | { type: 'lookup'; lookup: Lookup; room: LookupRoom }
  /** The switch was turned off, here or in the settings. */
  | { type: 'records'; on: boolean }
  /** Whether Google hears the person right now. */
  | { type: 'link'; up: boolean }
  /** An estimate from Google's list prices. */
  | { type: 'cost'; usd: number }
  /** An exchange stands in the chat now. */
  | { type: 'saved' }
  | { type: 'unsaved'; code: string }
  /** The user spoke over the reply: drop what has not been played. */
  | { type: 'interrupted' }
  | { type: 'turn' }
  | { type: 'ping' }
  | { type: 'end'; reason: LiveEndReason }
  /** `detail`: where it failed, and Google's code for it. */
  | { type: 'error'; code: string; detail?: string };

/** A recording that a model on this Mac writes down while it goes on. */
export interface RecordingView {
  id: string;
  /** `writing`: nothing more is recorded, and some of it is not written down yet. */
  state: 'open' | 'writing' | 'done' | 'failed';
  /** Where its sound is. `waiting`: in memory until the Keychain has answered. */
  place: 'waiting' | 'disk' | 'memory';
  /** Why it is not on the disk. */
  why?: 'key' | 'space';
  error?: string;
  /** The words since those the page has, and how many there are now. */
  words: string[];
  have: number;
  seconds: number;
  /** How far it is written down. */
  written: number;
  /** All of its words, once it is done. */
  text?: string;
  /** Seconds at the end of a recording from before that cannot be opened any more. */
  lost?: number;
}
/** A recording whose words never reached a message. */
export interface Leftover { id: string; at: number; seconds: number; open: boolean; bytes: number }

/** How many days recordings can stay. `0`: none is kept. Without a number they stay until they are deleted. */
export const KEEP_DAYS = [0, 7, 30, 90] as const;
export type KeepDays = (typeof KEEP_DAYS)[number];
/** A recording that stays on this Mac, encrypted. */
export interface KeptSound {
  id: string;
  at: number;
  seconds: number;
  bytes: number;
  /** Lumen ended while it was recorded, so its end can be missing. */
  cut?: boolean;
  /** The message its words were sent in. */
  chat?: string;
  turn?: string;
}
export interface KeptSounds {
  days: KeepDays | null;
  recordings: KeptSound[];
  /** Those whose words never reached a message, unless a window has them now. */
  waiting?: Leftover[];
  /** The room both take. */
  bytes: number;
  /** The file with the choice cannot be read, so nothing is deleted by age until somebody chooses again. */
  unread?: boolean;
}
