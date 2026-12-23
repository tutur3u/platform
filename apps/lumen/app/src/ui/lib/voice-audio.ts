import { LIVE_OUTPUT_RATE } from '../../voice/types';
import { ApiError } from '../api';
import { decodePcm, loudness, Resampler } from './voice-pcm';

export interface Microphone {
  close(): void;
}

/** Present only in the desktop app, which answers for the microphone itself. */
const desktopMicrophone = () => (window as Window & { lumenMicrophone?: () => Promise<boolean> }).lumenMicrophone;

const BLOCK = 2048;

/**
 * Opens the microphone for as long as `signal` allows. It can only be called from a user
 * action, and the browser shows its own permission prompt.
 *
 * Samples are read with a ScriptProcessorNode: an AudioWorklet needs its own script file,
 * and Lumen's page policy allows neither blob nor inline scripts.
 */
export async function openMicrophone(context: AudioContext, signal: AbortSignal, options: {
  onAudio: (pcm: Int16Array, level: number) => void;
  /** The device was unplugged or its permission withdrawn. */
  onLost: () => void;
}): Promise<Microphone> {
  let stream: MediaStream;
  try {
    await desktopMicrophone()?.();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    throw new ApiError(name === 'NotAllowedError' || name === 'SecurityError' ? desktopMicrophone() ? 'voice_mic_app' : 'voice_mic_denied'
      : name === 'NotFoundError' ? 'voice_mic_missing' : 'voice_mic_failed');
  }
  const release = () => { for (const track of stream.getTracks()) track.stop(); };
  if (signal.aborted) {
    // Closed while the permission prompt was open.
    release();
    throw new ApiError('cancelled');
  }
  let source: MediaStreamAudioSourceNode;
  let processor: ScriptProcessorNode;
  try {
    const resampler = new Resampler(context.sampleRate);
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(BLOCK, 1, 1);
    processor.onaudioprocess = ({ inputBuffer }) => {
      const samples = inputBuffer.getChannelData(0);
      options.onAudio(resampler.push(samples), loudness(samples));
    };
    source.connect(processor);
    // The node only runs when connected. It writes nothing, so the output is silent.
    processor.connect(context.destination);
    await context.resume();
  } catch {
    release();
    throw new ApiError('voice_mic_failed');
  }
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    signal.removeEventListener('abort', close);
    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    release();
  };
  stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (open) options.onLost(); });
  if (signal.aborted) {
    close();
    throw new ApiError('cancelled');
  }
  signal.addEventListener('abort', close, { once: true });
  return { close };
}

/** Plays reply audio back to back as it arrives. */
export class Player {
  private readonly playing = new Set<AudioBufferSourceNode>();
  private next = 0;

  constructor(private readonly context: AudioContext, private readonly onChange: (speaking: boolean) => void) {}

  play(data: string) {
    const samples = decodePcm(data);
    if (!samples.length) return;
    const buffer = this.context.createBuffer(1, samples.length, LIVE_OUTPUT_RATE);
    buffer.copyToChannel(samples, 0);
    const node = this.context.createBufferSource();
    node.buffer = buffer;
    node.connect(this.context.destination);
    node.onended = () => {
      this.playing.delete(node);
      if (!this.playing.size) this.onChange(false);
    };
    // A short lead on the first piece hides uneven arrival.
    this.next = Math.max(this.next, this.context.currentTime + 0.06);
    node.start(this.next);
    this.next += buffer.duration;
    this.playing.add(node);
    if (this.playing.size === 1) this.onChange(true);
  }

  stop() {
    for (const node of this.playing) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    if (this.playing.size) this.onChange(false);
    this.playing.clear();
    this.next = 0;
  }
}

/** Runs `stop` when the page is hidden or left, so the microphone never stays on out of sight. */
export function whenHidden(stop: () => void) {
  const hidden = () => { if (document.visibilityState === 'hidden') stop(); };
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', stop);
  return () => {
    document.removeEventListener('visibilitychange', hidden);
    window.removeEventListener('pagehide', stop);
  };
}
