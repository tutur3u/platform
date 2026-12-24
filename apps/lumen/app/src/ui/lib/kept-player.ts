import { useSyncExternalStore } from 'react';
import { LIVE_INPUT_RATE } from '../../voice/types';
import { reader } from '../reader';
import { keptPart } from '../voice-kept-api';

export interface Playing { id: string; state: 'preparing' | 'playing' | 'paused' | 'failed'; seconds: number; damaged?: boolean; error?: unknown }

type Context = Pick<AudioContext, 'currentTime' | 'destination' | 'createBuffer' | 'createBufferSource' | 'suspend' | 'resume' | 'close'>;

/** Sound is asked for when less than this is left to play. */
const AHEAD = 10;

/** Plays one recording at a time, part by part, so an hour of it is never in memory at once. */
export class KeptPlayer {
  private now?: Playing;
  private context?: Context;
  private run = new AbortController();
  private sources: AudioBufferSourceNode[] = [];
  /** Where in the recording `context.currentTime` zero would be. */
  private zero = 0;
  /** How far there is sound already. */
  private until = 0;
  private asking = false;
  private timer?: ReturnType<typeof setInterval>;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly part: typeof keptPart = keptPart, private readonly open: () => Context = () => new AudioContext()) {
    reader.subscribe(() => { if (reader.current() && reader.current()!.state !== 'paused') this.pause(); });
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly current = () => this.now;
  private set(now?: Playing) {
    this.now = now;
    for (const listener of [...this.listeners]) listener();
  }

  /** How far it has played, in seconds. */
  get at() {
    if (!this.now) return 0;
    const at = this.context && this.until ? this.zero + this.context.currentTime : this.zero;
    return Math.max(0, Math.min(at, this.now.seconds));
  }

  play(id: string, seconds: number, from = 0) {
    this.stop();
    reader.stop();
    this.set({ id, state: 'preparing', seconds });
    this.zero = from;
    this.context = this.open();
    this.timer = setInterval(() => this.look(), 250);
    void this.more(from);
  }

  private async more(from: number) {
    if (this.asking || !this.now) return;
    this.asking = true;
    const { run, now: { id } } = this;
    try {
      const { pcm, seconds, damaged } = await this.part(id, from, run.signal);
      if (run.signal.aborted) return;
      const context = this.context!;
      if (this.now!.state === 'preparing') this.zero = from - context.currentTime;
      const count = pcm.length / 2;
      if (count) {
        const buffer = context.createBuffer(1, count, LIVE_INPUT_RATE);
        const samples = buffer.getChannelData(0);
        const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        for (let index = 0; index < count; index += 1) samples[index] = view.getInt16(index * 2, true) / 0x8000;
        // It came too late and the sound stood still. It goes on from there instead of leaving that much out.
        if (from - this.zero < context.currentTime) this.zero = from - context.currentTime;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(from - this.zero);
        this.sources = [...this.sources.slice(-1), source];
      }
      this.until = from + count / LIVE_INPUT_RATE;
      this.set({ id, seconds, damaged, state: this.now!.state === 'paused' ? 'paused' : 'playing' });
    } catch (error) {
      if (run.signal.aborted) return;
      const { seconds } = this.now!;
      this.end();
      this.set({ id, seconds, state: 'failed', error });
    } finally {
      if (this.run === run) this.asking = false;
    }
  }

  private look() {
    if (this.now?.state !== 'playing') return;
    if (this.until >= this.now.seconds - 0.02 && this.at >= this.now.seconds - 0.02) return this.stop();
    if (this.until < this.now.seconds - 0.01 && this.until - this.at < AHEAD) void this.more(this.until);
  }

  seek(to: number) { if (this.now) this.play(this.now.id, this.now.seconds, Math.max(0, Math.min(to, this.now.seconds - 0.1))); }

  pause() {
    if (this.now?.state !== 'playing') return;
    void this.context!.suspend();
    this.set({ ...this.now, state: 'paused' });
  }
  resume() {
    if (this.now?.state !== 'paused') return;
    reader.stop();
    void this.context!.resume();
    this.set({ ...this.now, state: 'playing' });
  }

  private end() {
    clearInterval(this.timer);
    this.run.abort();
    this.run = new AbortController();
    this.asking = false;
    this.until = 0;
    for (const source of this.sources.splice(0)) {
      try {
        source.stop();
      } catch {
        // It has ended already.
      }
    }
    void this.context?.close().catch(() => {});
    this.context = undefined;
  }
  stop() {
    if (!this.now) return;
    this.end();
    this.set(undefined);
  }
}

export const keptPlayer = new KeptPlayer();
export const useKeptPlaying = (id: string) => useSyncExternalStore(keptPlayer.subscribe, () => keptPlayer.current()?.id === id ? keptPlayer.current() : undefined);
