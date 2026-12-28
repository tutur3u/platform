import { LIVE_OUTPUT_RATE } from '../../voice/types';
import { ApiError } from '../api';
import { reader } from '../reader';
import { keptPlayer } from './kept-player';
import { type Instead, openChosen } from './microphones';
import { decodePcm, loudness, Resampler } from './voice-pcm';

export interface Microphone {
  close(): void;
}

/** Present only in the desktop app, which answers for the microphone itself. */
const desktopMicrophone = () => (window as Window & { lumenMicrophone?: () => Promise<boolean> }).lumenMicrophone;

const BLOCK = 2048;
/** Time for the page to show that another microphone is used, before it is listened to. */
const SAID_MS = 100;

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
  /** Another microphone than the chosen one is about to be used. Told before anything of it is heard. */
  onInstead: (instead: Instead) => void;
}): Promise<Microphone> {
  // The microphone would hear a message that is being read aloud.
  reader.stop();
  keptPlayer.stop();
  // A muted recording is still active. Cover the permission request too.
  const hold = (event: Event) => event.preventDefault();
  window.addEventListener('tuturuuu:before-update', hold);
  const clear = () => window.removeEventListener('tuturuuu:before-update', hold);
  let stream: MediaStream;
  let instead: Instead | undefined;
  try {
    // False when the app saw no click or key press, for example when a screen reader pressed the button.
    if (await desktopMicrophone()?.() === false) throw new ApiError('voice_mic_press');
    ({ stream, instead } = await openChosen(signal));
  } catch (error) {
    clear();
    if (error instanceof ApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    throw new ApiError(name === 'NotAllowedError' || name === 'SecurityError' ? desktopMicrophone() ? 'voice_mic_app' : 'voice_mic_denied'
      : name === 'NotFoundError' ? 'voice_mic_missing' : 'voice_mic_failed');
  }
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
    clear();
  };
  if (instead && !signal.aborted) {
    options.onInstead(instead);
    await new Promise((resolve) => setTimeout(resolve, SAID_MS));
  }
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

/** The most that may wait to be played in a natural talk when Gemini is quiet or was spoken over, in seconds. */
const AHEAD = 0.25;
/** Below this a piece of reply audio is silence. */
const QUIET = 0.004;
/** A pause inside a sentence is played, a longer silence is not. */
const PAUSE = 0.6;

/**
 * Plays reply audio back to back as it arrives.
 *
 * A natural talk sends sound without a break, silence too, and up to three seconds early. What is late then is caught up
 * in the silence, so no word is cut.
 */
export class Player {
  private readonly playing = new Map<AudioBufferSourceNode, number>();
  private next = 0;
  /** How long the silence at the end of what is played lasts, in seconds. */
  private pause = 0;

  constructor(private readonly context: AudioContext, private readonly onChange: (speaking: boolean) => void, private readonly natural = false) {}

  play(data: string) {
    const samples = decodePcm(data);
    if (!samples.length) return;
    const quiet = this.natural && samples.every((value) => Math.abs(value) < QUIET);
    const seconds = samples.length / LIVE_OUTPUT_RATE;
    // The next words start when they come.
    if (quiet && (!this.playing.size || this.pause + seconds > PAUSE || this.next - this.context.currentTime > AHEAD)) return;
    this.pause = quiet ? this.pause + seconds : 0;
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
    this.playing.set(node, this.next);
    this.next += buffer.duration;
    if (this.playing.size === 1) this.onChange(true);
  }

  /** Natural talk only: Gemini was spoken over and stops by itself, so only what it says right now is still played. */
  giveWay() {
    if (!this.natural) return;
    const until = this.context.currentTime + AHEAD;
    for (const [node, from] of this.playing) {
      if (from < until) continue;
      node.onended = null;
      node.stop();
      node.disconnect();
      this.playing.delete(node);
      this.next = Math.min(this.next, from);
    }
    if (!this.playing.size) this.onChange(false);
  }

  stop() {
    for (const node of this.playing.keys()) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    if (this.playing.size) this.onChange(false);
    this.playing.clear();
    this.next = 0;
  }
}

/** Every window that is open in the page, such as Settings or the one for Talk. */
export const openWindows = (): Element[] => [...document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')];

/**
 * Runs `stop` when the page is hidden or left, or another window opens over it, so the microphone never stays on out
 * of sight, and when a message begins to be read aloud or a recording to play, before its first sound.
 */
export function whenHidden(stop: (why: 'hidden' | 'covered') => void) {
  const leave = () => stop('hidden');
  const hidden = () => { if (document.visibilityState === 'hidden') leave(); };
  // The windows open now hold what listens, or lie behind it. One that closes and opens again counts as another.
  let known = new Set(openWindows());
  const watch = new MutationObserver(() => {
    const open = openWindows();
    if (open.some((item) => !known.has(item))) stop('covered');
    else known = new Set(open);
  });
  watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ['role', 'data-state'] });
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', leave);
  const unread = [reader, keptPlayer].map((sound) => sound.subscribe(() => { if (sound.current() && sound.current()!.state !== 'paused') leave(); }));
  return () => {
    for (const end of unread) end();
    watch.disconnect();
    document.removeEventListener('visibilitychange', hidden);
    window.removeEventListener('pagehide', leave);
  };
}
