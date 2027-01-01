/** Speech that a model on this Mac writes down. What Chat and Settings know of it. */

export type SpeechModelHere = {
  id: string;
  name: string;
  sizeBytes: number;
  isHere: boolean;
};
export type SpeechDownload = {
  state: 'idle' | 'working' | 'done' | 'cancelled' | 'failed';
  model?: string;
  completed?: number;
  total?: number;
  code?: string;
};
export type DictationState = {
  /** False where the speech engine doesn't run. Then nothing of it is shown. */
  isSupported: boolean;
  models: SpeechModelHere[];
  download: SpeechDownload;
  /** The one that writes: the most exact one that is here. */
  model: string | null;
};

/** Every code that a page gets. Any other one becomes `failed`. */
export const DICTATION_CODES = [
  ...['cancelled', 'offline', 'other_version', 'unknown', 'invalid_request'],
  ...['microphone_off', 'local_job_busy'],
  ...['download_integrity', 'download_failed', 'download_source'],
  ...['voice_busy', 'voice_no_speech', 'voice_local_missing'],
  ...['voice_local_damaged', 'voice_local_unsupported', 'voice_local_failed'],
] as const;

export type DictationAnswer<Value> = { value: Value } | { code: string };

/** One piece of a recording: a WAV file with 16,000 samples of 16 bits each second. */
export const WAV_HEAD = 44;
export const PIECE_SECONDS = 30;
export const PIECE_BYTES = WAV_HEAD + PIECE_SECONDS * 16_000 * 2;
