import type { LiveMessage } from '../voice/live-wire';

/** One thing the person said and what came back. */
export interface Exchange {
  id: number;
  heard: string;
  said: string;
  at: number;
  /** Answered or spoken over: what comes next belongs to the next one. */
  closed: boolean;
  /** Lookups that still run. */
  pending: number;
  /** What the person said is complete. */
  heardAll: boolean;
  /** Pieces of speech that have not ended. */
  open: Set<string>;
}

/** The most text of one side that is kept. */
const MOST = 20_000;
/** How long a finished exchange waits for the rest of its text. */
const LATE_MS = 2_000;

/** Small words that say "go on". In a natural talk they are no question, and Gemini keeps speaking. */
const NOD = /^[\s.,!?…-]*(?:(?:yeah|yep|yes|uh|huh|mm+|hm+|mhm+|right|ok|okay|got|it|sure|i|see|oh|ah|wow|nice|ừ|vâng|dạ|à)(?:[\s.,!?…-]+|$))*$/iu;

/**
 * Sorts what was heard and said into questions and answers. Google sends both on tracks of their own, in no fixed
 * order, so the text of a question can come after its answer has begun.
 */
export class Exchanges {
  private readonly tracks = new Map<string, Exchange>();
  private readonly waiting = new Map<Exchange, ReturnType<typeof setTimeout>>();
  /** Not handed over yet. */
  private readonly unfinished = new Set<Exchange>();
  private readonly listeners = new Set<() => void>();
  private readonly nods = new Map<string, string>();
  private count = 0;
  current: Exchange;

  /** `done` gets every exchange in which something was answered, once. */
  constructor(private readonly done: (exchange: Exchange) => void, private readonly now = Date.now, private readonly natural = false) { this.current = this.next(); }

  private next(): Exchange {
    const exchange = { id: this.count++, heard: '', said: '', at: this.now(), closed: false, pending: 0, heardAll: false, open: new Set<string>() };
    this.unfinished.add(exchange);
    return exchange;
  }

  /**
   * What counts of a piece of speech. In a natural talk the person can speak while Gemini does. "Yeah" is then left out.
   * Anything else is a new question, from its first word on.
   */
  words({ id, role, text, state }: Extract<LiveMessage, { type: 'speech' }>) {
    const track = `${role} ${id}`;
    // Without a question yet, this is its text, which can come after the answer has begun.
    if (!this.natural || role !== 'user' || this.tracks.has(track) || !this.current.heard) return text;
    if (!this.nods.has(track) && ![...this.current.open].some((open) => open.startsWith('model '))) return text;
    const all = (this.nods.get(track) ?? '') + text;
    if (!NOD.test(all)) { this.nods.delete(track); return all; }
    if (state === 'stop') this.nods.delete(track);
    else this.nods.set(track, all);
    return undefined;
  }

  /** Adds a piece of speech and says which exchange it belongs to. */
  speech({ id, role, text, state }: Extract<LiveMessage, { type: 'speech' }>): Exchange {
    const track = `${role} ${id}`;
    let exchange = this.tracks.get(track);
    if (!exchange) {
      const { closed, heard, heardAll, said } = this.current;
      if (closed || (role === 'user' && (heardAll || (this.natural && heard)) && said)) {
        this.close();
        this.current = this.next();
      }
      exchange = this.current;
      this.tracks.set(track, exchange);
      exchange.open.add(track);
    }
    if (role === 'user') exchange.heard = (exchange.heard + text).slice(0, MOST);
    else exchange.said = (exchange.said + text).slice(0, MOST);
    if (state === 'stop') {
      this.tracks.delete(track);
      exchange.open.delete(track);
      if (role === 'user') exchange.heardAll = true;
      this.settle(exchange);
    }
    for (const listener of [...this.listeners]) listener();
    return exchange;
  }

  /** Waits a moment for the words of the question, which can come after the lookup it led to. */
  async question(exchange: Exchange, ms: number, signal: AbortSignal) {
    if (exchange.heardAll || signal.aborted) return exchange.heard;
    await new Promise<void>((resolve) => {
      const end = () => { clearTimeout(timer); this.listeners.delete(look); signal.removeEventListener('abort', end); resolve(); };
      const look = () => { if (exchange.heardAll) end(); };
      const timer = setTimeout(end, ms);
      this.listeners.add(look);
      signal.addEventListener('abort', end, { once: true });
    });
    return exchange.heard;
  }

  /** The reply is complete, or was spoken over. An exchange without a reply stays open for it. */
  close(interrupted = false) {
    if (this.current.closed || (!this.current.said && !interrupted)) return;
    this.current.closed = true;
    this.settle(this.current);
  }

  /** Gemini has nothing more to say. In a natural talk it can say "one moment" while it looks something up: the answer still comes. */
  idle() { if (!this.natural || !this.current.pending) this.close(); }

  /** What a lookup is for. It can be asked for before a word of the new question is there, and is never for the last one. */
  asking() {
    if (this.current.closed) this.current = this.next();
    return this.current;
  }

  lookup(exchange: Exchange, change: 1 | -1) {
    exchange.pending += change;
    this.settle(exchange);
  }

  private settle(exchange: Exchange) {
    if (!exchange.closed || exchange.pending) return;
    if (!exchange.open.size) return this.finish(exchange);
    if (this.waiting.has(exchange)) return;
    this.waiting.set(exchange, setTimeout(() => this.finish(exchange), LATE_MS));
  }

  private finish(exchange: Exchange) {
    clearTimeout(this.waiting.get(exchange));
    this.waiting.delete(exchange);
    for (const track of exchange.open) this.tracks.delete(track);
    // Whatever comes later no longer counts.
    if (this.unfinished.delete(exchange) && exchange.said.trim()) this.done(exchange);
  }

  /** The talk is over: what was answered so far is complete now. */
  end() {
    for (const exchange of [...this.unfinished]) {
      exchange.closed = true;
      this.finish(exchange);
    }
  }
}
