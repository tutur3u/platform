import type { SpeechModelId } from '../voice/local-catalog';
import { ApiError } from './api';
import type { Instead } from './lib/microphones';
import { type Clip, recordedClip, type Recording } from './lib/voice-recording';
import { startTake, type Take, type TakeHooks } from './lib/voice-take';
import { reader } from './reader';

/** What was said, on this Mac until its words are in the message. */
export interface Said { take: Take; seconds: number }

/** Dictation with a model on this Mac: speak, stop, and the words stand in the unsent message. */
export type DictationState =
  /** `instead`: another microphone than the chosen one is used. */
  | { name: 'opening'; instead?: Instead }
  /** `text` are the words so far. `unkept`: why a crash would lose what was said. */
  | { name: 'recording'; since: number; text?: string; unkept?: Take['unkept']; instead?: Instead }
  /** `slept`: it ended by itself, because the Mac slept or the microphone stopped. `missing`: seconds that Lumen lost when it ended.
   * `lost`: seconds at the end of an older recording that do not open. */
  | { name: 'writing'; text?: string; written?: number; seconds?: number; slept?: boolean; missing?: number; lost?: number }
  /** `text` was written down but does not fit into the message. */
  | { name: 'failed'; error: unknown; clip?: Said; text?: string };

interface Target {
  model: SpeechModelId;
  /** Asked once more when macOS has let the microphone open. */
  may?: () => boolean;
  /** Characters left in the message, asked when the words are there. Undefined while there is no chat for them. */
  room: () => number | undefined;
  onText: (text: string) => void;
  /** The recording stays on this Mac under this ID. */
  onKept?: (id: string) => void;
  /** Only when the person asks for it after a failure here. It still says what Google gets before sending. */
  onGoogle: (clip: Clip) => void;
}

const write = ({ take }: Said, model: SpeechModelId, signal: AbortSignal) => take.write(model, signal);
const start = (hooks: TakeHooks): Recording => startTake(hooks);

/** How long its bar may take to appear after the press. */
const BAR_MS = 300;

/** One recording and its words. It only knows the model on this Mac: whatever fails stays here. */
export class Dictation {
  private now?: DictationState;
  private target?: Target;
  private recording?: Recording;
  private request?: AbortController;
  /** What is being written down. */
  private clip?: Said;
  /** Written down before there was a chat to put it in. */
  private said = '';
  private aside?: (clip: Said) => void;
  private bars = 0;
  private alone?: ReturnType<typeof setTimeout>;
  private readonly listeners = new Set<() => void>();
  /** Told many times a second, so it goes past React. */
  onLevel?: (level: number) => void;

  constructor(private readonly record = start, private readonly transcribe = write) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly current = () => this.now;

  /** What was said and is not in the message yet. Only the person drops it. */
  get kept() {
    if (this.now?.name !== 'failed') return false;
    return Boolean(this.now.text || (this.now.clip && !(this.now.error instanceof ApiError && this.now.error.code === 'voice_no_speech')));
  }

  /** Something is being said or written down, or stands here and not in the message yet. */
  get waiting() { return Boolean(this.now) && (this.now!.name !== 'failed' || this.kept); }

  /** The microphone is open or about to be. */
  get listening() { return this.now?.name === 'opening' || this.now?.name === 'recording'; }

  /** A bar that can stop it is on the page, until the returned function is called. Without one the microphone closes. */
  bar() {
    this.bars += 1;
    let there = true;
    return () => {
      if (!there) return;
      there = false;
      this.bars -= 1;
      this.look(0);
    };
  }
  private look(after: number) {
    clearTimeout(this.alone);
    if (this.listening) this.alone = setTimeout(() => { if (this.listening && !this.bars) this.leave(); }, after);
  }

  private set(now?: DictationState) {
    this.now = now;
    for (const listener of this.listeners) listener();
  }

  /** Only after a press: this opens the microphone. False when one is running, or what was said before still waits. */
  start(target: Target) {
    if (this.kept || (this.now && this.now.name !== 'failed')) return false;
    // The microphone would hear a message that is being read aloud.
    reader.stop();
    // Nothing was heard in the one before.
    if (this.now?.name === 'failed') this.now.clip?.take?.drop();
    this.target = target;
    this.set({ name: 'opening' });
    let instead: Instead | undefined;
    const recording = this.record({
      model: target.model,
      onInstead: (other) => {
        if (this.recording !== recording) return;
        instead = other;
        this.set({ name: 'opening', instead });
      },
      onStart: () => {
        if (this.recording !== recording) return;
        if (target.may?.() === false) this.discard();
        else this.set({ name: 'recording', since: Date.now(), ...(instead ? { instead } : {}) });
      },
      onLevel: (level) => this.onLevel?.(level),
      onView: ({ text, unkept }) => {
        if (this.recording === recording && this.now?.name === 'recording' && (this.now.text !== text || this.now.unkept !== unkept)) this.set({ ...this.now, text, unkept });
      },
      onClip: (clip) => {
        if (this.recording !== recording) return clip.take?.drop();
        if (this.aside) this.aside(clip);
        else void this.finish(clip);
      },
      onError: (error) => { if (this.recording === recording) this.set({ name: 'failed', error }); },
    });
    this.recording = recording;
    this.look(BAR_MS);
    return true;
  }

  /** What was said before in a recording that has no window any more, or that was dropped by a slip. */
  resume(target: Target, clip: Said) {
    if (this.now) return false;
    this.target = target;
    void this.finish(clip);
    return true;
  }

  /** Ends it without its words, but gives back what was said as long as nobody deletes it. */
  setAside(): Said | undefined {
    let clip = this.now?.name === 'failed' ? this.now.clip : this.clip;
    if (this.now?.name === 'recording') {
      this.aside = (said) => { clip = said; };
      this.recording?.stop();
      this.aside = undefined;
    }
    this.request?.abort();
    this.request = undefined;
    this.recording = undefined;
    this.clip = undefined;
    this.said = '';
    this.set(undefined);
    return clip;
  }

  /** Ends the recording and turns it into text. Before the microphone is open there is nothing to keep. */
  stop() {
    if (this.now?.name === 'opening') this.discard();
    else if (this.now?.name === 'recording') this.recording?.stop();
  }

  /** Its chat is left: the microphone closes, and what was said is still written down. */
  leave() {
    this.stop();
    if (this.now?.name === 'failed' && !this.kept) this.discard();
  }

  /** There is a chat for the words now. */
  arrive() {
    const { said } = this;
    this.said = '';
    if (said) this.place(said);
  }

  /** The words that are not in a message yet. */
  get words() { return this.said || (this.now && 'text' in this.now ? this.now.text ?? '' : ''); }

  /** Drops the recording, or stops writing it down. Nothing reaches the message. */
  discard() {
    const { recording, request } = this;
    const clip = this.now?.name === 'failed' ? this.now.clip : this.clip;
    this.recording = undefined;
    this.request = undefined;
    this.clip = undefined;
    this.said = '';
    recording?.discard();
    request?.abort();
    clip?.take?.drop();
    this.set(undefined);
  }

  /** Once more with the words that did not fit, or with the recording that failed. */
  retry() {
    if (this.now?.name !== 'failed') return;
    if (this.now.text) this.place(this.now.text);
    else if (this.now.clip) void this.finish(this.now.clip);
  }

  /** Never cut what was said: words that do not fit stay in sight. */
  private place(text: string) {
    const { room, onText, onKept } = this.target!;
    const left = room();
    if (left === undefined) { this.said = text; return; }
    const clip = this.now?.name === 'failed' ? this.now.clip : this.clip;
    if (text.length > left) { this.set({ name: 'failed', error: new ApiError('voice_no_room'), text, clip }); return; }
    this.clip = undefined;
    this.set(undefined);
    onText(text);
    // Only now: until its words are in the message, the sound is what is left of them.
    void clip?.take?.keep().then((id) => { if (id) onKept?.(id); });
  }

  /** The person's own choice after the model on this Mac failed. Sends nothing itself: the window asks first. */
  useGoogle() {
    const state = this.now;
    if (state?.name !== 'failed' || !state.clip) return;
    this.set(undefined);
    this.target!.onGoogle(recordedClip(state.clip));
  }

  private async finish(clip: Said) {
    const target = this.target!;
    const request = new AbortController();
    this.recording = undefined;
    this.request = request;
    this.clip = clip;
    const { take, seconds } = clip;
    const show = () => this.set({ name: 'writing', text: take?.text, written: take?.written, seconds, slept: take?.ending === 'slept', missing: take?.missing || undefined, lost: take?.lost });
    if (take) take.onView = () => { if (this.request === request) show(); };
    show();
    try {
      const text = (await this.transcribe(clip, target.model, request.signal)).trim();
      if (this.request !== request) return;
      this.request = undefined;
      if (!text) throw new ApiError('voice_no_speech');
      this.place(text);
    } catch (error) {
      if (request.signal.aborted) return;
      this.request = undefined;
      this.clip = undefined;
      this.set({ name: 'failed', error, clip });
    }
  }
}

/** Held at least this long, the keys record only while they are down. */
const HOLD_MS = 350;

/**
 * Control, Shift and Space. A short press starts and the next one stops; held down, it records until
 * let go. `letGo` also comes when the microphone is not open yet: it must not open after that. Space is one of the keys after which the desktop app allows the microphone, once, so the
 * shortcut needs no more rights than the button.
 */
export function dictationKeys({ start, stop, active, letGo }: {
  start: () => void;
  stop: () => void;
  active: () => boolean;
  letGo: () => void;
}) {
  let down: number | undefined;
  // When the keys moved, not when a busy page got round to it.
  const release = (event: Pick<Event, 'timeStamp'>) => {
    if (down !== undefined && event.timeStamp - down >= HOLD_MS && active()) letGo();
    down = undefined;
  };
  return {
    keydown(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'repeat' | 'timeStamp' | 'preventDefault'>) {
      if (event.code !== 'Space' || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat) return;
      if (active()) { down = undefined; stop(); return; }
      down = event.timeStamp;
      start();
    },
    keyup(event: Pick<KeyboardEvent, 'code' | 'key' | 'timeStamp'>) {
      if (event.code === 'Space' || event.key === 'Control' || event.key === 'Shift') release(event);
    },
    /** The keys went up where the page could not hear it. */
    blur: release,
  };
}
