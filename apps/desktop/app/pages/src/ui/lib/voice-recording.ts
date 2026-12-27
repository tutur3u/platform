import { type AudioType, audioType, LIVE_INPUT_RATE, TRANSCRIBE_MAX_BYTES } from '../../voice/types';
import { ApiError } from '../api';
import type { Instead } from './microphones';
import { openMicrophone, whenHidden } from './voice-audio';
import { encodeWav, Resampler } from './voice-pcm';
import type { Take } from './voice-take';

/** Audio held in this page until the user sends or drops it. */
export interface Clip {
  /** Its request to Google went out, whatever became of it. */
  sent?: boolean;
  audio: Blob;
  mime: AudioType;
  name?: string;
  seconds?: number;
  /** What was recorded here. Its sound is not in the page but encrypted on this Mac, so `audio` is empty. */
  take?: Take;
  /** The encrypted recording it was taken from goes. Called once its words are here, or nobody wants them. */
  done?: () => void;
}

export function clipFromFile(file: File): Clip {
  const mime = audioType(file.name);
  if (!mime) throw new ApiError('voice_audio_type');
  if (!file.size || file.size > TRANSCRIBE_MAX_BYTES) throw new ApiError('voice_audio_size');
  return { audio: file, mime, name: file.name };
}

/** A chosen file as the 16 kHz WAV a model on this computer takes. The page decodes it, so no other program sees it. */
export async function localClip(clip: Clip): Promise<Clip> {
  // Recordings made here are in that form already. A chosen WAV can be any kind.
  if (!clip.name) return clip;
  let samples: Float32Array;
  try {
    const decoded = await new OfflineAudioContext(1, 1, LIVE_INPUT_RATE).decodeAudioData(await clip.audio.arrayBuffer());
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
    samples = channels[0]!.map((_, at) => channels.reduce((sum, channel) => sum + channel[at]!, 0) / channels.length);
  } catch {
    throw new ApiError('voice_audio_type');
  }
  if (samples.length * 2 + 44 > TRANSCRIBE_MAX_BYTES) throw new ApiError('voice_local_long');
  const audio = new Blob([encodeWav([new Resampler(LIVE_INPUT_RATE).push(samples)])]);
  return { ...clip, audio, mime: 'audio/wav', seconds: samples.length / LIVE_INPUT_RATE };
}

/** A recording as the window for dictating has it. */
export const recordedClip = ({ take, seconds }: { take: Take; seconds: number }): Clip =>
  ({ audio: new Blob(), mime: 'audio/wav', seconds, take, done: () => take.drop() });

/** The base64 the local API takes. */
export const clipData = (clip: Clip) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(new ApiError('voice_audio_type'));
  reader.readAsDataURL(clip.audio);
});

export interface Recording {
  stop(): void;
  discard(): void;
}

/**
 * For the short test in Settings, and for Google while its switch is off: records in the page until stopped or the page is hidden. Nothing is
 * sent: `onClip` hands the recording back, and the user decides.
 */
export function startRecording(options: {
  /** Another microphone than the chosen one is used. Comes before `onStart`. */
  onInstead: (instead: Instead) => void;
  onStart: () => void;
  onLevel: (level: number) => void;
  onClip: (clip: Clip) => void;
  onError: (error: unknown) => void;
  /** Seconds after which it stops by itself. */
  most?: number;
}): Recording {
  const controller = new AbortController();
  const context = new AudioContext();
  const chunks: Int16Array[] = [];
  let samples = 0;
  let done = false;
  const close = () => {
    if (done) return false;
    done = true;
    unwatch();
    controller.abort();
    void context.close().catch(() => {});
    options.onLevel(0);
    return true;
  };
  const stop = () => {
    if (!close()) return;
    if (samples < LIVE_INPUT_RATE / 4) return options.onError(new ApiError('voice_too_short'));
    options.onClip({ audio: new Blob([encodeWav(chunks)]), mime: 'audio/wav', seconds: samples / LIVE_INPUT_RATE });
  };
  const unwatch = whenHidden(stop);
  openMicrophone(context, controller.signal, {
    onAudio: (pcm, level) => {
      chunks.push(pcm);
      samples += pcm.length;
      options.onLevel(level);
      if (options.most && samples >= options.most * LIVE_INPUT_RATE) stop();
    },
    onLost: stop,
    onInstead: (instead) => { if (!done) options.onInstead(instead); },
  }).then(() => { if (!done) options.onStart(); }, (error) => { if (close()) options.onError(error); });
  return { stop, discard: () => { close(); } };
}
