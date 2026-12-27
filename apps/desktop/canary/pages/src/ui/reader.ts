import { useSyncExternalStore } from 'react';
import { type ReadingLanguage, readingLanguage, speakable } from '../voice/read-aloud';
import { spokenWords, wavSound, wordTimes } from '../voice/word-times';
import { api, ApiError } from './api';
import { readPreference, writePreference } from './preferences';

/** Times the usual speed. The page plays the sound faster or slower at the same pitch. */
export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type Speed = (typeof SPEEDS)[number];
const KEYS = { en: 'lumen.voice.readEnglish', vi: 'lumen.voice.readVietnamese', speed: 'lumen.voice.readSpeed' } as const;

/** The chosen voice of this Mac by name. Empty picks the usual one. */
export const chosenVoice = (language: ReadingLanguage) => readPreference(KEYS[language]) ?? '';
export const chosenSpeed = (): Speed => SPEEDS.find((speed) => String(speed) === readPreference(KEYS.speed)) ?? 1;

export interface Reading {
  /** The message, and whether it stands in the small window. */
  key: string;
  compact: boolean;
  language: ReadingLanguage;
  /** The paragraph being read, counted from 0. */
  part: number;
  parts: number;
  state: 'preparing' | 'reading' | 'paused';
  /** This Mac has no voice for the language. */
  noVoice?: boolean;
  error?: string;
}

type Sound = Pick<HTMLAudioElement, 'play' | 'pause' | 'src' | 'defaultPlaybackRate' | 'playbackRate' | 'currentTime' | 'onended' | 'onerror' | 'removeAttribute'>;

/** The sound of one paragraph and when each of its words starts, in seconds. */
interface Spoken { url: string; starts: number[] }

async function fetchSound(text: string, language: ReadingLanguage, voice: string, signal: AbortSignal): Promise<Spoken> {
  const { audio } = await api<{ audio: string }>('/api/voice/read', { method: 'POST', signal, body: { text, language, voice } });
  const file = Uint8Array.from(atob(audio), (letter) => letter.charCodeAt(0));
  const { samples, rate } = wavSound(file);
  return { url: URL.createObjectURL(new Blob([file], { type: 'audio/wav' })), starts: wordTimes(text, samples, rate) };
}

/** Reads one message at a time, paragraph by paragraph. The next one is made while one plays. */
export class Reader {
  private now?: Reading;
  private texts: string[] = [];
  /** Kept until the reading stops, so that going back is immediate. */
  private sounds = new Map<number, Promise<Spoken>>();
  private run = new AbortController();
  /** Goes up with each change of what plays, so that a late answer changes nothing. */
  private turn = 0;
  /** When the words of the paragraph in the player start. */
  private starts?: number[];
  /** The word to begin the next paragraph with. */
  private from = 0;
  private audio?: Sound;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly player: () => Sound = () => new Audio(), private readonly make = fetchSound) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly current = () => this.now;

  private set(now?: Reading) {
    this.now = now;
    for (const listener of this.listeners) listener();
  }

  /** False when the message has no words to read, such as one with only code. */
  start(message: { key: string; compact: boolean; text: string }) {
    this.stop();
    const texts = speakable(message.text);
    if (!texts.length) return false;
    this.texts = texts;
    // One language for the whole message, so a short line does not change the voice.
    this.set({ key: message.key, compact: message.compact, language: readingLanguage(message.text), part: 0, parts: texts.length, state: 'preparing' });
    void this.play(0);
    return true;
  }

  private sound(part: number) {
    const kept = this.sounds.get(part);
    if (kept) return kept;
    const { language } = this.now!;
    const made = this.make(this.texts[part]!, language, chosenVoice(language), this.run.signal);
    // Waited for later or never. The paragraph that needs it hears of a failure.
    made.catch(() => { if (this.sounds.get(part) === made) this.sounds.delete(part); });
    this.sounds.set(part, made);
    return made;
  }

  private forget() {
    this.run.abort();
    this.run = new AbortController();
    this.turn += 1;
    this.starts = undefined;
    this.audio?.pause();
    this.audio?.removeAttribute('src');
    for (const sound of this.sounds.values()) void sound.then(({ url }) => URL.revokeObjectURL(url), () => {});
    this.sounds.clear();
  }

  private async play(part: number, from = 0) {
    const turn = ++this.turn;
    this.starts = undefined;
    this.from = from;
    const paused = this.now!.state === 'paused';
    this.set({ ...this.now!, part, state: paused ? 'paused' : 'preparing', error: undefined, noVoice: undefined });
    try {
      const { url, starts } = await this.sound(part);
      if (turn !== this.turn) return;
      const audio = this.audio ??= this.player();
      audio.onended = () => { if (turn === this.turn) this.next(part); };
      audio.onerror = () => { if (turn === this.turn) this.fail(new ApiError('voice_read_failed')); };
      audio.src = url;
      // A new sound starts at the default speed.
      audio.defaultPlaybackRate = audio.playbackRate = chosenSpeed();
      if (from) audio.currentTime = starts[from] ?? 0;
      this.starts = starts;
      if (part + 1 < this.texts.length) void this.sound(part + 1);
      if (this.now!.state !== 'paused') await this.sing(turn);
    } catch (error) {
      if (turn === this.turn) this.fail(error);
    }
  }

  private async sing(turn: number) {
    try {
      await this.audio!.play();
    } catch (error) {
      // `AbortError`: it was paused before it had started.
      if (turn !== this.turn || this.now?.state === 'paused' || (error instanceof Error && error.name === 'AbortError')) return;
      // The browser wants a press first: the Play button is one.
      if (error instanceof Error && error.name === 'NotAllowedError') { this.set({ ...this.now!, state: 'paused' }); return; }
      throw error;
    }
    if (turn === this.turn && this.now?.state === 'preparing') this.set({ ...this.now, state: 'reading' });
  }

  private next(part: number) {
    if (part + 1 < this.texts.length) void this.play(part + 1);
    else this.stop();
  }

  private fail(error: unknown) {
    const code = error instanceof ApiError ? error.code : 'voice_read_failed';
    this.forget();
    this.set({ ...this.now!, state: 'paused', noVoice: code === 'voice_read_vi' || code === 'voice_read_en', error: code });
  }

  pause() {
    if (!this.now || this.now.state === 'paused') return;
    this.audio?.pause();
    this.set({ ...this.now, state: 'paused' });
  }

  resume() {
    if (this.now?.state !== 'paused') return;
    this.set({ ...this.now, state: 'preparing' });
    // After a failure the paragraph starts again. One that is still being made plays when it is there.
    if (this.now.error) void this.play(this.now.part);
    else if (this.starts) void this.sing(this.turn).catch((error) => this.fail(error));
  }

  /** Every word of the message in the order it is read. */
  words() {
    return this.texts.flatMap((text) => spokenWords(text));
  }

  /** The place in `words()` of the word being read. */
  word(): number | undefined {
    if (!this.now || this.now.error) return undefined;
    const before = this.texts.slice(0, this.now.part).reduce((sum, text) => sum + spokenWords(text).length, 0);
    if (!this.starts?.length) return before + this.from;
    const time = this.audio?.currentTime ?? 0;
    const next = this.starts.findIndex((start) => start > time + 0.02);
    return before + (next < 0 ? this.starts.length : Math.max(next, 1)) - 1;
  }

  /** Goes on from a word, counted as in `words()`. A paused reading starts again there. */
  seek(word: number) {
    if (!this.now) return;
    let part = 0;
    let left = word;
    for (; part + 1 < this.texts.length; part += 1) {
      const count = spokenWords(this.texts[part]!).length;
      if (left < count) break;
      left -= count;
    }
    this.audio?.pause();
    if (part === this.now.part && this.starts && this.audio) {
      this.audio.currentTime = this.starts[left] ?? 0;
      this.set({ ...this.now, state: 'preparing' });
      void this.sing(this.turn).catch((error) => this.fail(error));
      return;
    }
    this.set({ ...this.now, state: 'preparing' });
    void this.play(part, left);
  }

  speed(speed: Speed) {
    writePreference(KEYS.speed, String(speed));
    if (this.audio) this.audio.defaultPlaybackRate = this.audio.playbackRate = speed;
    if (this.now) this.set({ ...this.now });
  }

  /** The paragraph starts again with the new voice. */
  voice(language: ReadingLanguage, name: string) {
    writePreference(KEYS[language], name);
    if (this.now?.language !== language) return;
    this.forget();
    if (this.now.error) this.set({ ...this.now, state: 'preparing' });
    void this.play(this.now.part);
  }

  stop() {
    if (!this.now) return;
    this.forget();
    this.set(undefined);
  }
}

export const reader = new Reader();
export const useReading = () => useSyncExternalStore(reader.subscribe, reader.current, reader.current);
