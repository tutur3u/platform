import {
  type DictationAnswer,
  type DictationState,
} from '../../../../../src/shared/dictation';
import { Cutter } from '../../../voice/cutter';
import { ApiError } from '../../api';
import { openMicrophone, whenHidden } from '../../lib/voice-audio';
import { encodeWav, joinPcm } from '../../lib/voice-pcm';
import { call, onClear } from '../../this-mac';
import { drafts } from './drafts';

const RATE = 16_000;
/** A recording ends by itself after this. What was said until then is written down. */
export const MOST_SECONDS = 600;
/** Shorter than any word. */
const LEAST = RATE / 10;

export type Dictating =
  | { state: 'opening'; chat: string }
  | { state: 'recording'; chat: string; since: number; words: string }
  | { state: 'writing'; chat: string; words: string }
  | { state: 'failed'; chat: string; words: string; code: string; canRetry: boolean };

type Listen = (
  signal: AbortSignal,
  hears: { onAudio(pcm: Int16Array, level: number): void; onLost(): void }
) => Promise<{ close(): void }>;

/** What it needs of the app and the browser. */
export interface Ways {
  ask<Value>(name: string, values?: object): Promise<DictationAnswer<Value>>;
  listen: Listen;
  /** The app hears that nobody listens any more. */
  closed(): void;
  /** Where the words go. */
  put(chat: string, words: string): void;
  /** Runs `stop` once the person can't see the sign any more. */
  watch(stop: () => void): () => void;
  /** `watch` hears only of changes, so this says how it is now. */
  isSeen(): boolean;
}

export const joinWords = (before: string, words: string) =>
  !before || !words || /\s$/.test(before)
    ? before + words
    : `${before} ${words}`;

/**
 * One recording at a time. While somebody speaks, each stretch between two
 * pauses goes to the model on this Mac. The words stand in the message box only
 * after Stop, so that they can be corrected before anything is sent. The sound
 * is only in this page, and gone as soon as it is written down.
 */
export function makeDictate(ways: Ways) {
  const listeners = new Set<() => void>();
  let now: Dictating | null = null;
  /** Ends whatever belongs to a recording that was thrown away. */
  let run = 0;
  let microphone = new AbortController();
  let cutter = new Cutter();
  /** Sound that is not cut into stretches yet, and the number of its first sample. */
  let rest: Int16Array[] = [];
  let first = 0;
  let samples = 0;
  let waiting: Int16Array[] = [];
  let writing = false;
  let unwatch = () => {};
  const level: { show?: (value: number) => void } = {};

  const set = (next: Dictating | null) => {
    now = next;
    for (const listener of listeners) listener();
  };
  /** Asked anew, because it may have changed during a wait. */
  const isOpening = () => now?.state === 'opening';
  const cut = (stretches: { from: number; to: number; quiet: boolean }[]) => {
    const last = stretches.at(-1);
    if (!last) return;
    const sound = joinPcm(rest);
    for (const { from, to, quiet } of stretches)
      if (!quiet && to - from >= LEAST)
        waiting.push(sound.slice(from - first, to - first));
    rest = [sound.slice(last.to - first)];
    first = last.to;
  };
  /** The sound is gone. */
  const empty = () => {
    cutter = new Cutter();
    rest = [];
    waiting = [];
    first = samples = 0;
  };
  const close = () => {
    unwatch();
    unwatch = () => {};
    microphone.abort();
    ways.closed();
  };
  const fail = (code: string) => {
    if (!now) return;
    const { chat } = now;
    const words = 'words' in now ? now.words : '';
    // The microphone doesn't go on as if nothing were wrong.
    if (now.state === 'recording' || now.state === 'opening') {
      close();
      const tail = cutter.end();
      if (tail) cut([tail]);
    }
    set({ state: 'failed', chat, words, code, canRetry: waiting.length > 0 });
  };
  const finish = () => {
    if (now?.state !== 'writing') return;
    const { chat, words } = now;
    if (!words) {
      set({ state: 'failed', chat, words, code: 'voice_no_speech', canRetry: false });
      return;
    }
    empty();
    set(null);
    ways.put(chat, words);
  };
  /** One stretch after the other, so the words stay in their order. */
  async function write() {
    if (writing) return;
    const mine = run;
    writing = true;
    try {
      while (waiting[0] && now && now.state !== 'failed') {
        const answer = await ways.ask<string>('write', {
          sound: encodeWav([waiting[0]]),
        });
        if (mine !== run) return;
        if ('code' in answer) return fail(answer.code);
        waiting.shift();
        if (answer.value && now && 'words' in now)
          set({ ...now, words: joinWords(now.words, answer.value.trim()) });
      }
    } finally {
      // A newer recording has its own.
      if (mine === run) writing = false;
    }
    if (mine === run && !waiting.length) finish();
  }
  const discard = () => {
    if (!now) return;
    const isOpen = now.state === 'recording' || now.state === 'opening';
    run += 1;
    writing = false;
    if (isOpen) close();
    empty();
    set(null);
  };
  const stop = () => {
    if (now?.state === 'opening') return discard();
    if (now?.state !== 'recording') return;
    close();
    const tail = cutter.end();
    if (tail) cut([tail]);
    set({ state: 'writing', chat: now.chat, words: now.words });
    void write();
  };

  return {
    level,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    now: () => now,
    /** Only after a press: the app allows one opening for each. */
    async start(chat = '') {
      if (now) return;
      run += 1;
      const mine = run;
      writing = false;
      empty();
      microphone = new AbortController();
      const { signal } = microphone;
      set({ state: 'opening', chat });
      const allowed = await ways.ask<null>('open');
      if (mine !== run) return;
      if ('code' in allowed) return fail(allowed.code);
      unwatch = ways.watch(stop);
      if (!ways.isSeen()) return discard();
      try {
        await ways.listen(signal, {
          onAudio(pcm, loud) {
            if (mine !== run || signal.aborted) return;
            level.show?.(loud);
            rest.push(pcm);
            samples += pcm.length;
            cut(cutter.push(pcm));
            if (waiting.length) void write();
            if (samples >= MOST_SECONDS * RATE) stop();
          },
          onLost: () => mine === run && stop(),
        });
      } catch (error) {
        if (mine === run)
          fail(error instanceof ApiError ? error.code : 'voice_mic_failed');
        return;
      }
      if (mine !== run || !isOpening()) return;
      if (!ways.isSeen()) return discard();
      set({ state: 'recording', chat, since: Date.now(), words: '' });
    },
    stop,
    discard,
    /** The sound that is still here is written down once more. */
    retry() {
      if (now?.state !== 'failed' || !now.canRetry) return;
      set({ state: 'writing', chat: now.chat, words: now.words });
      void write();
    },
    /** What was written before something failed goes into the box as it is. */
    keep() {
      if (now?.state !== 'failed') return;
      const { chat, words } = now;
      discard();
      if (words) ways.put(chat, words);
    },
  };
}
export type Dictate = ReturnType<typeof makeDictate>;

export async function askDictation<Value>(
  name: string,
  values: object = {}
): Promise<DictationAnswer<Value>> {
  const answer = await call(`dictation.${name}`, values);
  return answer.ok
    ? (answer.value as DictationAnswer<Value>)
    : { code: answer.why === 'unknown' ? 'unknown' : 'failed' };
}
export const dictationState = () => askDictation<DictationState>('state');

/** An app that would restart or quit by itself asks this first. */
export const holdWhile = (page: EventTarget, one: Pick<Dictate, 'now'>) =>
  page.addEventListener('tuturuuu:before-update', (event) => {
    if (one.now()) event.preventDefault();
  });

let sound: AudioContext | undefined;
export const dictate = makeDictate({
  ask: askDictation,
  async listen(signal, hears) {
    sound ??= new AudioContext();
    return openMicrophone(sound, signal, {
      ...hears,
      // Nobody can choose a microphone here, so it is always the one of the Mac.
      onInstead: () => {},
    });
  },
  closed() {
    window.tuturuuu?.microphone.closed();
    void sound?.suspend().catch(() => {});
  },
  isSeen: () => document.visibilityState === 'visible',
  put(chat, words) {
    const { text } = drafts.of(chat);
    drafts.write(chat, joinWords(text, words));
  },
  watch(stop) {
    const ends = [whenHidden(stop), window.tuturuuu?.microphone.onEnd(stop)];
    return () => {
      for (const end of ends) end?.();
    };
  },
});
// Another person is there now. What the one before said is not theirs.
if (typeof window !== 'undefined') {
  onClear((reason) => {
    if (reason === 'account') dictate.discard();
    else dictate.stop();
  });
  // The sound is only here until it is written down, also after a failure.
  holdWhile(window, dictate);
}
