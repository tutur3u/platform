import { LIVE_INPUT_RATE, type Leftover, type RecordingView, TRANSCRIBE_MODEL } from '../../voice/types';
import { api, ApiError } from '../api';
import { voicePreferences } from '../voice-preferences';
import type { Instead } from './microphones';
import { openMicrophone, whenHidden } from './voice-audio';
import { encodeBase64, joinPcm, pcmBytes } from './voice-pcm';
import type { Recording } from './voice-recording';

const PATH = '/api/voice/recordings';
/** Sound leaves the page this often, so a crash loses about that much. */
const SEND = LIVE_INPUT_RATE;
/** The most in one request, when several had to wait. */
const MOST = 30 * LIVE_INPUT_RATE;
/** How long each new try waits when Lumen does not answer. */
const TRIES = [500, 1_500, 4_000];
const LOOK_MS = 400;
/** Lumen hears this often that a window still has its recording. */
const HERE_MS = 10_000;
/** No sound for this long: the Mac slept, or the microphone stopped. */
const GAP_MS = 10_000;

const rest = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(new ApiError('cancelled')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/** Tells Lumen which window asks. Two browsers cannot see each other's windows, so Lumen keeps them apart. */
const WINDOW = crypto.randomUUID();
const at = (id: string, what = '') => `${PATH}/${id}${what}?window=${WINDOW}`;
const here = new Set<Take>();
// A window that is loaded again or closed lets go at once, so the next one can offer what was said.
globalThis.addEventListener?.('pagehide', () => { for (const take of here) take.away(); });

const lockName = (id: string) => `lumen-dictation:${id}`;
/** Held for as long as this window has the recording. The browser lets go when the window ends, however it ends. */
function hold(id: string) {
  let release = () => {};
  void navigator.locks?.request(lockName(id), () => new Promise<void>((resolve) => { release = resolve; })).catch(() => {});
  return () => release();
}

/** Recordings that no window has any more. */
export async function leftTakes(): Promise<{ left: Leftover[]; later?: number }> {
  const { recordings, later } = await api<{ recordings: Leftover[]; later?: number }>(`${PATH}?window=${WINDOW}`);
  if (!recordings.some(({ open }) => open)) return { left: recordings, later };
  const held = new Set((await navigator.locks?.query())?.held?.map(({ name }) => name));
  // A window of this browser that stands still is not heard by Lumen, but it still has its lock.
  return { left: recordings.filter(({ id, open }) => !open || !held.has(lockName(id))), later };
}
export const offeredTake = (id: string) => api(at(id, '/offered'), { method: 'POST', body: {} });
export const dropTake = (id: string) => api(at(id), { method: 'DELETE' });

/**
 * One recording, however long. A model on this Mac writes it down while it goes on; for Google it waits for the person's
 * yes. The page holds only the sound that Lumen does not have yet.
 */
export class Take {
  private id?: string;
  private view?: RecordingView;
  private opening?: Promise<void>;
  private release = () => {};
  private waiting: Int16Array[] = [];
  private samples = 0;
  /** How many of them Lumen has. */
  private sent = 0;
  private sending?: Promise<void>;
  private gone = false;
  private ended = false;
  private failed?: unknown;
  /** Until Lumen has heard that no more goes to Google. */
  private holding?: Promise<unknown>;
  /** The yes that counts now. Taking it back names it, so it counts in whatever order the two arrive. */
  private yes?: string;
  private readonly words: string[] = [];
  /** Hears whenever there are new words, or something about the recording changed. */
  onView?: () => void;
  /** Lumen does not take the sound, or the model fails. The microphone must not go on as if nothing were wrong. */
  onBroken?: (error: unknown) => void;
  /** Why it ended by itself. */
  ending?: 'slept';
  /** Seconds that are gone because Lumen ended while they were only in its memory. */
  missing = 0;
  private readonly beat: ReturnType<typeof setInterval>;

  constructor(private readonly model: string, left?: Pick<Leftover, 'id' | 'seconds'>) {
    here.add(this);
    this.beat = setInterval(() => this.alive(), HERE_MS);
    if (left) {
      this.id = left.id;
      this.samples = left.seconds * LIVE_INPUT_RATE;
      // Nobody sends for it any more, so what is written down is asked for once more.
      this.ended = true;
      this.failed = new ApiError('voice_recording_gone');
      this.release = hold(left.id);
      return;
    }
    this.open().catch((error) => this.break(error));
  }

  /** Its answer is not used: it can come after a newer one. */
  private alive() {
    if (this.id) void api(`${at(this.id)}&have=${this.words.length}`).catch((error) => {
      if (error instanceof ApiError && ['voice_recording_elsewhere', 'voice_recording_gone'].includes(error.code)) this.break(error);
    });
  }
  away() { if (this.id) void api(at(this.id, '/release'), { method: 'POST', body: { yes: this.yes }, keepalive: true }).catch(() => {}); }
  private leave() {
    this.gone = true;
    this.waiting = [];
    clearInterval(this.beat);
    here.delete(this);
    this.release();
  }

  private open() {
    if (this.id) return Promise.resolve();
    const { style, language } = voicePreferences();
    return this.opening ??= api<RecordingView>(`${PATH}?window=${WINDOW}`, { method: 'POST', body: { model: this.model, style, language } }).then((view) => {
      this.id = view.id;
      this.take(view);
      if (this.gone) this.drop();
      else this.release = hold(view.id);
    }).finally(() => { this.opening = undefined; });
  }

  get text() { return this.words.filter(Boolean).join(' '); }
  get seconds() { return this.samples / LIVE_INPUT_RATE; }
  get written() { return this.view?.written ?? 0; }
  /** Seconds at the end of a recording from before that do not open. */
  get lost() { return this.view?.lost; }
  /** Why its sound is in memory only, so it is gone if Lumen ends. */
  get unkept() { return this.view?.place === 'memory' ? this.view.why : undefined; }

  private break(error: unknown) {
    if (this.failed || this.gone) return;
    this.failed = error;
    this.onBroken?.(error);
  }

  private take(view: RecordingView) {
    // Two answers can cross. Only words that follow on those here are new.
    const fresh = view.words.slice(view.words.length - (view.have - this.words.length));
    if (view.have > this.words.length && fresh.length === view.have - this.words.length) this.words.push(...fresh);
    this.view = view;
    if (view.state === 'failed') this.break(new ApiError(view.error!));
    this.onView?.();
  }

  push(pcm: Int16Array) {
    this.waiting.push(pcm);
    this.samples += pcm.length;
    if (this.waiting.reduce((sum, { length }) => sum + length, 0) >= SEND) void this.send();
  }

  /** One request at a time and in order. What could not be sent stays here for the next try. */
  private send() {
    return this.sending ??= this.run().finally(() => { this.sending = undefined; });
  }
  private async run() {
    try {
      await this.open();
      while (this.waiting.length && !this.gone && !this.failed) {
        let [count, size] = [0, 0];
        while (count < this.waiting.length && (!count || size + this.waiting[count]!.length <= MOST)) size += this.waiting[count++]!.length;
        const body = { at: this.sent, audio: encodeBase64(pcmBytes(joinPcm(this.waiting.slice(0, count)))) };
        const view = await this.reach(() => api<RecordingView>(at(this.id!, '/sound'), { method: 'POST', body: { ...body, have: this.words.length }, keepalive: size <= SEND * 1.4 }));
        this.sent += size;
        this.waiting.splice(0, count);
        this.take(view);
        // Together they are one request again, so a slow answer does not make more of them.
        if (this.waiting.reduce((sum, { length }) => sum + length, 0) < SEND && !this.ended) break;
      }
    } catch (error) {
      this.break(error);
    }
  }

  private async reach<T>(ask: () => Promise<T>, signal?: AbortSignal) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await ask();
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'offline') || attempt >= TRIES.length) throw error;
        await rest(TRIES[attempt]!, signal);
      }
    }
  }

  /**
   * All of its words. Called again after a failure, it goes on where that happened. With Google's model this is the
   * person's yes to send it, and ending `signal` takes that back.
   */
  async write(model: string, signal: AbortSignal) {
    const yes = this.yes = model === TRANSCRIBE_MODEL ? crypto.randomUUID() : undefined;
    const hold = () => { if (this.id) this.holding = this.reach(() => api(at(this.id!, '/hold'), { method: 'POST', body: { yes }, keepalive: true })).catch(() => {}); };
    if (yes) signal.addEventListener('abort', hold, { once: true });
    try {
      return await this.finish(model, signal, yes);
    } finally {
      signal.removeEventListener('abort', hold);
      if (this.yes === yes) this.yes = undefined;
    }
  }
  private async finish(model: string, signal: AbortSignal, yes?: string) {
    this.ended = true;
    await this.holding;
    await this.sending;
    // Lumen did not even begin, for example without a model. All of the sound is still here.
    if (this.failed && !this.id) { await this.open(); this.failed = undefined; }
    signal.throwIfAborted();
    if (this.failed || yes) {
      const { style, language } = voicePreferences();
      const more = this.waiting.length > 0;
      const view = await this.reach(() => api<RecordingView>(at(this.id!, '/again'), { method: 'POST', signal, body: { model, style, language, have: this.words.length, more, ...(yes ? { consent: true, yes } : {}) } }), signal);
      this.failed = undefined;
      // Lumen was started again and has only what was on the disk. The rest of it goes on from there, and the page says what is gone.
      const has = Math.round(view.seconds * LIVE_INPUT_RATE);
      if (has < this.sent) {
        this.missing = (this.sent - has) / LIVE_INPUT_RATE;
        this.sent = has;
      }
      this.take(view);
    }
    await this.send();
    if (this.failed) throw this.failed;
    if (this.view?.state === 'open') this.take(await this.reach(() => api<RecordingView>(at(this.id!, '/end'), { method: 'POST', signal, body: { have: this.words.length } }), signal));
    while (this.view?.state === 'writing') {
      await rest(LOOK_MS, signal);
      this.take(await this.reach(() => api<RecordingView>(`${at(this.id!)}&have=${this.words.length}`, { signal }), signal));
    }
    if (this.failed) throw this.failed;
    return this.view?.text ?? '';
  }

  /** Its words are in a message. The ID when the recording stays on this Mac, encrypted. */
  async keep() {
    this.leave();
    if (!this.id) return undefined;
    // Asked again only while Lumen does not answer. What it never hears about is offered at the next start.
    const { kept } = await this.reach(() => api<{ kept: boolean }>(at(this.id!, '/keep'), { method: 'POST', body: {} })).catch(() => ({ kept: false }));
    return kept ? this.id : undefined;
  }

  /** Nobody wants it. The sound is deleted. */
  drop() {
    this.leave();
    if (this.id) void this.reach(() => dropTake(this.id!)).catch(() => {});
  }
}

export interface TakeHooks {
  model: string;
  /** Another microphone than the chosen one is used. */
  onInstead: (instead: Instead) => void;
  onStart: () => void;
  onLevel: (level: number) => void;
  /** New words, or something else about it changed. */
  onView: (take: Take) => void;
  onClip: (clip: { take: Take; seconds: number }) => void;
  onError: (error: unknown) => void;
}

/** Records until stopped, however long, unless the page is hidden or the Mac sleeps. */
export function startTake({ model, onInstead, onStart, onLevel, onView, onClip, onError }: TakeHooks): Recording {
  const controller = new AbortController();
  const context = new AudioContext();
  const take = new Take(model);
  let done = false;
  let last = 0;
  const close = () => {
    if (done) return false;
    done = true;
    clearInterval(watch);
    unwatch();
    controller.abort();
    void context.close().catch(() => {});
    onLevel(0);
    return true;
  };
  const stop = () => {
    if (!close()) return;
    if (take.seconds < 0.25) { take.drop(); return onError(new ApiError('voice_too_short')); }
    onClip({ take, seconds: take.seconds });
  };
  const slept = () => {
    if (!last || Date.now() - last < GAP_MS) return false;
    take.ending = 'slept';
    stop();
    return true;
  };
  const watch = setInterval(slept, 2_000);
  const unwatch = whenHidden(stop);
  take.onView = () => { if (!done) onView(take); };
  take.onBroken = (error) => {
    if (done) return;
    // With something said there is something to keep. Its bar says what is wrong and offers to try again.
    if (take.seconds >= 0.25) stop();
    else if (close()) { take.drop(); onError(error); }
  };
  openMicrophone(context, controller.signal, {
    onAudio: (pcm, level) => {
      if (slept()) return;
      last = Date.now();
      take.push(pcm);
      onLevel(level);
    },
    onLost: stop,
    onInstead: (instead) => { if (!done) onInstead(instead); },
  }).then(() => { if (!done) onStart(); }, (error) => { if (close()) { take.drop(); onError(error); } });
  return { stop, discard: () => { close(); take.drop(); } };
}
