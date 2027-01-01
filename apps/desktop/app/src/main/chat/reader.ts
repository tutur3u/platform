import {
  activityOf,
  type Stage,
  stageOf,
} from '../../shared/lumen-activity.ts';
import type { Page } from '../pages/bridge.ts';
import { Failed, shortCode } from './engine.ts';
import { MOST_CHANGES } from './values.ts';

/** Letters of an answer that are shown while it is written. All of it is in the chat. */
const SHOWN = 20_000;
/** One line of the engine. The last one carries the whole chat. */
const LINE_BYTES = 1_024 * 1_024;
/** A model on this Mac can be quiet for long before its first word. */
const SILENCE_MS = 20 * 60_000;
const NEXT_MS = 10_000;
/** Two answers to the page are at least this far apart. */
const APART_MS = 150;

const DONE = '{"type":"done"';

export type SoFar = {
  change: number;
  state: 'waiting' | 'writing' | 'done' | 'failed';
  text: string;
  code?: string;
  /** The model has the question and began. */
  read?: true;
  stages?: Stage[];
};

export type Times = { silence?: number; next?: number; keep?: number[] };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One answer while the engine writes it. Stopping to read doesn't stop it. */
export class Reader {
  readonly chat: string;
  readonly run: string;
  readonly page: Page;
  /** Ends the reading, never the answer. */
  readonly left = new AbortController();
  #far: SoFar = { change: 0, state: 'waiting', text: '' };
  #wake = new Set<() => void>();
  #turn = 0;
  #answeredAt = Number.NEGATIVE_INFINITY;
  readonly #times: Required<Omit<Times, 'keep'>>;

  constructor(
    run: { chat: string; run: string; page: Page },
    times: Times = {}
  ) {
    this.chat = run.chat;
    this.run = run.run;
    this.page = run.page;
    this.#times = { silence: SILENCE_MS, next: NEXT_MS, ...times };
  }

  get isOpen(): boolean {
    const { state } = this.#far;
    return state === 'waiting' || state === 'writing';
  }

  get isWaitedFor(): boolean {
    return this.#wake.size > 0;
  }

  #set(next: Partial<SoFar>) {
    if (!this.isOpen) return;
    const change = Math.min(this.#far.change + 1, MOST_CHANGES);
    this.#far = { ...this.#far, ...next, change };
    if (next.state === 'failed' || next.state === 'done')
      delete this.#far.stages;
    this.#wakeAll();
  }

  #wakeAll() {
    for (const wake of [...this.#wake]) wake();
  }

  /** The words so far can repeat what was deleted for good, so they go too. */
  fail(code: string) {
    this.#set({ state: 'failed', text: '', code });
  }

  leave() {
    this.left.abort();
    this.fail('cancelled');
  }

  #hear(line: string) {
    if (line.startsWith(DONE)) return this.#set({ state: 'done' });
    const event: unknown = JSON.parse(line);
    if (typeof event !== 'object' || event === null || !('type' in event))
      throw new Failed('bad_answer');
    const { type, text, waiting, code, far } = event as Record<string, unknown>;
    const state = waiting === true ? 'waiting' : 'writing';
    if (type === 'thinking' || type === 'step') {
      const stage =
        type === 'thinking'
          ? 'thinking'
          : stageOf('step' in event ? event.step : null);
      const before = this.#far.stages ?? [];
      if (stage && (type !== 'thinking' || before.at(-1) !== stage))
        this.#set({ stages: [...before.slice(-31), stage] });
      return;
    }
    if (type === 'read') this.#set({ read: true });
    else if (type === 'delta' && typeof text === 'string')
      this.#set({
        state: 'writing',
        text: (this.#far.text + text).slice(0, SHOWN),
      });
    else if (type === 'again') this.#set({ text: '' });
    else if (type === 'waiting') this.#set({ state });
    else if (type === 'joined') {
      const { text: all, read } = (far ?? {}) as Record<string, unknown>;
      this.#set({
        state,
        ...(typeof read === 'number' && { read: true }),
        stages: activityOf(far),
        text: typeof all === 'string' ? all.slice(0, SHOWN) : '',
      });
    } else if (type === 'error') this.fail(shortCode(code));
  }

  /** Never throws. However the stream ends, the state says so. */
  async read(
    body: ReadableStream<Uint8Array> | null,
    finished?: () => void
  ): Promise<void> {
    const reader = body?.getReader();
    const quit = () => void reader?.cancel().catch(() => {});
    this.left.signal.addEventListener('abort', quit, { once: true });
    let silence: NodeJS.Timeout | undefined;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        this.fail('unknown');
        quit();
      }, this.#times.silence);
      silence.unref();
    };
    let parts: Uint8Array[] = [];
    let size = 0;
    const add = (part: Uint8Array) => {
      size += part.byteLength;
      parts.push(part);
      if (size <= LINE_BYTES) return;
      // The answer is stored. The page reads the chat for it.
      const start = Buffer.concat(parts).subarray(0, DONE.length).toString();
      if (start === DONE) this.#set({ state: 'done' });
      throw new Failed('too_large');
    };
    try {
      while (reader && this.isOpen) {
        listen();
        const { done, value } = await reader.read();
        if (done) break;
        if (!this.page.isCurrent()) this.leave();
        let from = 0;
        for (
          let end = value.indexOf(10);
          end >= 0 && this.isOpen;
          end = value.indexOf(10, from)
        ) {
          add(value.subarray(from, end));
          const line = Buffer.concat(parts, size).toString('utf8');
          [parts, size, from] = [[], 0, end + 1];
          if (line.trim()) this.#hear(line);
          // Only a complete engine event proves completion. Truncation, a
          // page leaving and local cancellation all require an engine check.
          if (finished && line.startsWith(DONE)) {
            const event = JSON.parse(line);
            if (event?.type === 'done' && Array.isArray(event.detail?.turns))
              finished();
          }
        }
        if (this.isOpen) add(value.subarray(from));
      }
    } catch {
      // Falls through: how it ended isn't known.
    } finally {
      clearTimeout(silence);
      this.left.signal.removeEventListener('abort', quit);
      // The engine may still write, or have stored the answer already.
      this.fail('unknown');
      quit();
    }
  }

  /** What there is after change number `after`, or what there is in the end. */
  async next(after: number): Promise<SoFar> {
    this.#turn += 1;
    const mine = this.#turn;
    // Only one waits. The one before it answers now.
    this.#wakeAll();
    if (this.#far.change <= after && this.isOpen)
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(late);
          this.#wake.delete(done);
          resolve();
        };
        const late = setTimeout(done, this.#times.next);
        this.#wake.add(done);
      });
    const wait = this.#answeredAt + APART_MS - Date.now();
    if (wait > 0 && mine === this.#turn) await pause(wait);
    this.#answeredAt = Date.now();
    return this.#far;
  }
}
