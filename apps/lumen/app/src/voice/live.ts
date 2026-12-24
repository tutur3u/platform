import { randomUUID } from 'node:crypto';
import { LumenError } from '../errors';
import type { TokenUsage } from '../generate/ai-logging';
import { redact } from '../secrets/redact';
import { guessedUse, naturalCost, talkCost } from '../live-talk/cost';
import { type Exchange, Exchanges } from '../live-talk/exchanges';
import type { RecordTalk } from '../live-talk/record-talk';
import type { LiveConnector, LiveOptions, LiveUpstream } from './gemini-live';
import type { LiveMessage, TalkUsage } from './live-wire';
import { LIVE_CHUNK_BYTES, LIVE_INPUT_RATE, LIVE_MAX_MS, LIVE_OUTPUT_RATE, type LiveEndReason, type LiveEvent } from './types';

export interface LiveLimits {
  connectMs: number;
  maxMs: number;
  /** How long a talk stays open without audio from the page: a closed or frozen tab. */
  idleMs: number;
  /** The same while muted. */
  mutedMs: number;
  /** How long nobody may speak. An open talk costs money, also in silence. */
  silentMs: number;
  /** How often a talk looks whether it may still go on. */
  checkMs: number;
  pingMs: number;
  /** How often the cost of a talk that is paid by the minute goes to the page. */
  costMs: number;
  /** Reply audio the page has not read yet. */
  backlogBytes: number;
}

export const LIVE_LIMITS: LiveLimits = {
  connectMs: 15_000, maxMs: LIVE_MAX_MS, idleMs: 20_000, mutedMs: 90_000, silentMs: 3 * 60_000, checkMs: 2_000, pingMs: 20_000, costMs: 5_000, backlogBytes: 16 * 1024 * 1024,
};

/** Audio may run this far ahead of the clock, so a stalled page can catch up. */
const BURST_SECONDS = 8;
const BYTES_PER_SECOND = LIVE_INPUT_RATE * 2;

export interface LiveReport {
  usage: TokenUsage;
  /** Whether Google accepted the connection, so the talk may be billed. */
  connected: boolean;
  durationMs: number;
  outcome: string;
  /** Where it failed, and Google's code for it. */
  reason?: string;
}

/** What a talk starts with: the connection, and what it may look up when the person allows that. */
export interface TalkStart { options: LiveOptions; records?: RecordTalk }

/**
 * One talk: the page reads events from one streamed response and posts microphone audio
 * in order. Whatever ends it (the page, a limit, Google) closes both sides once.
 */
class LiveTalk {
  readonly id = randomUUID();
  private controller?: ReadableStreamDefaultController<Uint8Array>;
  private upstream?: LiveUpstream;
  private ended = false;
  private nextSeq = 0;
  private received = 0;
  private connectedAt = 0;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private usage?: TalkUsage;
  /** Google's report was of everything so far. */
  private whole = false;
  /** What was used before Google began to count anew, as it does after a lost connection, and its last report since then. */
  private earlier?: TalkUsage;
  private last?: TalkUsage;
  /** For when Google never says what was used: bytes of sound it sent, those of earlier replies, and text it was given. */
  private readonly told = { bytes: 0, before: 0, chars: 0 };
  private guess?: TalkUsage;
  /** Lookups Gemini has no answer to yet. */
  private readonly asking = new Set<string>();
  /** Pieces of sound and speech that came while it had none. */
  private readonly early = new Set<string>();
  private readonly exchanges: Exchanges;

  constructor(private readonly limits: LiveLimits, private readonly onEnd: (report: LiveReport) => void, private readonly maySend: () => boolean,
    private readonly records?: RecordTalk, private readonly natural = false) {
    this.exchanges = new Exchanges((exchange) => this.save(exchange), Date.now, natural);
    if (records) records.exchanges = this.exchanges;
  }

  open(connector: LiveConnector, options: LiveOptions, signal?: AbortSignal) {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => { this.controller = controller; },
      cancel: () => this.finish('stopped'),
    }, new ByteLengthQueuingStrategy({ highWaterMark: this.limits.backlogBytes }));
    signal?.addEventListener('abort', () => this.finish('stopped'), { once: true });
    if (signal?.aborted) this.finish('stopped');
    else {
      this.told.chars = options.instruction.length + JSON.stringify(options.tools).length;
      void this.connect(connector, options);
    }
    return stream;
  }

  private async connect(connector: LiveConnector, options: LiveOptions) {
    if (this.staysHere()) return;
    this.after('connect', this.limits.connectMs, () => this.fail('provider_timeout'));
    try {
      const upstream = await connector(options, {
        onMessage: (message) => this.message(message),
        onClose: (code, reason) => (code ? this.fail(code, reason) : this.finish('closed')),
      });
      // The page left, the wait ran out, or nothing may be sent any more, while Google was answering.
      if (this.ended || this.staysHere()) return close(upstream);
      this.upstream = upstream;
      this.connectedAt = Date.now();
      this.clear('connect');
      this.after('limit', this.limits.maxMs, () => this.finish('limit'));
      this.awake(this.limits.idleMs);
      this.spoken();
      this.ping();
      this.check();
      if (this.natural) this.count();
      this.send({ type: 'ready', id: this.id, limitMs: this.limits.maxMs, records: Boolean(this.records?.records) });
    } catch (error) {
      if (error instanceof LumenError) this.fail(error.code, error.detail);
      else this.fail('provider_error');
    }
  }

  audio(seq: unknown, data: unknown) {
    if (this.ended || !this.upstream) throw new LumenError('voice_ended', 409);
    if (seq !== this.nextSeq || typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new LumenError('invalid_request');
    const bytes = Buffer.from(data, 'base64').length;
    if (!bytes || bytes % 2 || bytes > LIVE_CHUNK_BYTES) throw new LumenError('invalid_request');
    const seconds = (Date.now() - this.connectedAt) / 1000;
    if (this.received + bytes > (seconds + BURST_SECONDS) * BYTES_PER_SECOND) throw new LumenError('request_too_large', 413);
    this.mustSend();
    this.nextSeq += 1;
    this.received += bytes;
    this.awake(this.limits.idleMs);
    this.forward((upstream) => upstream.sendAudio(data));
  }

  mute() {
    if (this.ended || !this.upstream) throw new LumenError('voice_ended', 409);
    this.mustSend();
    this.awake(this.limits.mutedMs);
    this.forward((upstream) => upstream.endAudio());
  }

  finish(reason: LiveEndReason) {
    this.end(reason, { type: 'end', reason });
  }

  /**
   * Ends the talk once nothing of this project may leave this Mac. The switch ends it by itself. This is looked at as well
   * before anything goes to Google, so no way of turning it on is missed.
   */
  private staysHere() {
    let may = false;
    try {
      may = this.maySend();
    } catch {
      // What cannot be checked is not allowed.
    }
    if (!may) this.finish('here');
    return !may;
  }

  private mustSend() {
    if (this.staysHere()) throw new LumenError('voice_ended', 409);
  }

  private fail(code: string, detail?: string) {
    this.end(code, { type: 'error', code, ...(detail ? { detail } : {}) }, detail);
  }

  /** The person turned lookups off. They cannot be turned on again in a running talk. */
  withoutRecords() {
    if (this.records?.turnOff()) this.send({ type: 'records', on: false });
  }

  /** Never throws: it is called from the connection's own loop. */
  private message(message: LiveMessage) {
    if (this.ended) return;
    // A natural talk sends sound all the time, also silence, so only words count there.
    if (message.type === 'speech' || (message.type === 'audio' && !this.natural) || message.type === 'call') this.spoken();
    if (message.type === 'audio') this.told.bytes += message.data.length * 3 / 4;
    if (this.guessed(message)) return;
    switch (message.type) {
      case 'link': return this.send(message);
      case 'audio': return this.send({ type: 'audio', data: message.data });
      case 'speech': {
        const text = this.exchanges.words(message);
        if (text === undefined) return;
        const { id } = this.exchanges.speech({ ...message, text });
        if (text) this.send({ type: message.role === 'user' ? 'heard' : 'said', exchange: id, text: redact(text) });
        return;
      }
      case 'interrupted':
        this.early.clear();
        this.records?.stop();
        this.exchanges.close(true);
        return this.send({ type: 'interrupted' });
      case 'idle':
        this.early.clear();
        this.guessUse();
        this.exchanges.idle();
        return this.send({ type: 'turn' });
      case 'call': return void this.lookUp(message);
      case 'usage': return this.addUsage(message.usage, message.whole);
      case 'leaving': return this.finish('limit');
      case 'ended': return this.finish('closed');
      case 'failed': return this.fail(message.code, message.reason);
    }
  }

  /**
   * What Gemini says before it has what it asked for can only be made up, so it is neither played, shown nor saved, to the
   * end of that piece. The answer after it is a new piece. Google cannot be told to wait. A natural talk is left alone: its
   * sound may never pause, and "one moment" belongs to it.
   */
  private guessed(message: LiveMessage) {
    if (this.natural || !(message.type === 'audio' || (message.type === 'speech' && message.role === 'model'))) return false;
    const piece = message.type === 'speech' ? `words ${message.id}` : message.stream && `sound ${message.stream}`;
    if (this.asking.size && piece) this.early.add(piece);
    return this.asking.size > 0 || (!!piece && this.early.has(piece));
  }

  private async lookUp({ id, name, input }: Extract<LiveMessage, { type: 'call' }>) {
    const { records } = this;
    if (!records) return this.fail('voice_protocol');
    this.asking.add(id);
    try {
      const answer = await records.call(name, input, this.exchanges.asking(), (lookup) => this.send({ type: 'lookup', lookup, room: records.room() }));
      // A call is always answered, also one nobody needs any more: Gemini may be waiting for it.
      if (!this.ended && !this.staysHere()) this.forward((upstream) => upstream.sendResult(id, name, () => {
        // It can have waited for a connection. Once the talk has ended, this is not sent.
        if (this.ended || this.staysHere()) return { failed: true, result: {} };
        const given = answer();
        this.asking.delete(id);
        this.told.chars += JSON.stringify(given.result).length;
        return given;
      }));
    } catch {
      this.fail('internal');
    }
  }

  private save(exchange: Exchange) {
    if (!this.records) return;
    try {
      this.records.save(exchange);
      this.send({ type: 'saved' });
    } catch (error) {
      this.send({ type: 'unsaved', code: error instanceof LumenError ? error.code : 'internal' });
    }
  }

  /** Whether anything may still be sent, and everything Gemini was given may still be read. */
  private check() {
    this.after('check', this.limits.checkMs, () => {
      if (this.staysHere()) return;
      if (this.records && !this.mayRead(this.records)) return this.finish('changed');
      if (!this.ended) this.check();
    });
  }

  private mayRead(talk: RecordTalk) {
    const { records } = talk;
    try {
      if (!talk.allowed()) return false;
    } catch {
      // What cannot be checked is not allowed.
      return false;
    }
    if (records && !talk.records) this.send({ type: 'records', on: false });
    return true;
  }

  /** Google reports what each reply used. */
  private addUsage(usage: TalkUsage, whole = false) {
    // Should Google ever send both, the parts are in the whole already.
    if (!whole && this.whole) return;
    this.whole = whole;
    const keys = Object.keys(usage) as (keyof TalkUsage)[];
    const sum = (a: TalkUsage, b?: TalkUsage) => Object.fromEntries(keys.map((key) => [key, a[key] + (b?.[key] ?? 0)])) as unknown as TalkUsage;
    if (whole) {
      // A total never becomes smaller, so one that did is of a new count. Only the split into text and sound can shift.
      const { last } = this;
      if (last && (usage.textIn + usage.audioIn < last.textIn + last.audioIn || usage.textOut + usage.audioOut < last.textOut + last.audioOut)) this.earlier = sum(last, this.earlier);
      this.last = usage;
      this.usage = sum(usage, this.earlier);
    } else this.usage = sum(usage, this.usage);
    this.cost();
  }

  /** Google said nothing of what this reply used. The person still sees that a talk costs something. */
  private guessUse() {
    if (this.usage || this.natural) return;
    const { bytes, before, chars } = this.told;
    const seconds = (sound: number) => sound / (LIVE_OUTPUT_RATE * 2);
    const more = guessedUse({ heard: this.received / BYTES_PER_SECOND, said: seconds(bytes), before: seconds(before), chars });
    this.told.before = bytes;
    if (this.guess) for (const key of Object.keys(more) as (keyof TalkUsage)[]) more[key] += this.guess[key];
    this.guess = more;
    this.cost();
  }

  private cost() {
    const usage = this.usage ?? this.guess ?? { textIn: 0, audioIn: 0, cachedText: 0, cachedAudio: 0, textOut: 0, audioOut: 0 };
    this.send({ type: 'cost', usd: this.natural ? naturalCost(Date.now() - this.connectedAt, usage) : talkCost(usage) });
  }

  private count() {
    this.after('cost', this.limits.costMs, () => {
      this.cost();
      if (!this.ended) this.count();
    });
  }

  private reported(): TokenUsage {
    if (!this.usage) return {};
    const { textIn, audioIn, cachedText, cachedAudio, textOut, audioOut } = this.usage;
    const [inputTokens, outputTokens, cacheReadTokens] = [textIn + audioIn, textOut + audioOut, cachedText + cachedAudio];
    return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, ...(cacheReadTokens ? { cacheReadTokens } : {}) };
  }

  private forward(action: (upstream: LiveUpstream) => void) {
    try {
      action(this.upstream!);
    } catch {
      this.fail('provider_error');
    }
  }

  private send(event: LiveEvent) {
    if (!this.controller) return;
    try {
      this.controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
    } catch {
      // The page stopped reading.
      this.finish('stopped');
      return;
    }
    if (!this.ended && (this.controller.desiredSize ?? 0) < 0) this.finish('stopped');
  }

  private end(outcome: string, last: LiveEvent, reason?: string) {
    if (this.ended) return;
    this.ended = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    if (this.upstream) close(this.upstream);
    this.records?.close();
    // The last answer is saved too, unless a record it may rest on is gone.
    this.exchanges.end();
    this.send(last);
    try {
      this.controller?.close();
    } catch {
      // Already cancelled by the page.
    }
    this.onEnd({
      usage: this.reported(), connected: this.connectedAt > 0,
      durationMs: this.connectedAt ? Date.now() - this.connectedAt : 0, outcome, reason,
    });
  }

  private awake(ms: number) {
    this.after('idle', ms, () => this.finish('idle'));
  }

  private spoken() {
    this.after('silent', this.limits.silentMs, () => this.finish('silent'));
  }

  private ping() {
    this.after('ping', this.limits.pingMs, () => {
      this.send({ type: 'ping' });
      if (!this.ended) this.ping();
    });
  }

  private after(name: string, ms: number, run: () => void) {
    this.clear(name);
    this.timers.set(name, setTimeout(run, ms));
  }

  private clear(name: string) {
    clearTimeout(this.timers.get(name));
    this.timers.delete(name);
  }
}

function close(upstream: LiveUpstream) {
  try {
    upstream.close();
  } catch {
    // Already closed.
  }
}

/** Holds the one talk that can run at a time. */
export class LiveRelay {
  private talk?: LiveTalk;
  private starting = false;

  /** `maySend`: whether anything of the project may leave this Mac. */
  constructor(private readonly connector: LiveConnector, private readonly maySend: () => boolean, private readonly limits: LiveLimits = LIVE_LIMITS) {}

  async start(
    prepare: () => Promise<TalkStart>, onEnd: (report: LiveReport) => void, signal?: AbortSignal
  ): Promise<ReadableStream<Uint8Array>> {
    if (this.talk || this.starting) throw new LumenError('voice_busy', 409);
    this.starting = true;
    try {
      const { options, records } = await prepare();
      if (signal?.aborted) {
        records?.close();
        throw new LumenError('cancelled', 499);
      }
      const talk: LiveTalk = new LiveTalk(this.limits, (report) => {
        if (this.talk === talk) this.talk = undefined;
        onEnd(report);
      }, this.maySend, records, options.style === 'natural');
      this.talk = talk;
      return talk.open(this.connector, options, signal);
    } finally {
      this.starting = false;
    }
  }

  get(id: string) {
    if (this.talk?.id !== id) throw new LumenError('voice_ended', 409);
    return this.talk;
  }

  withoutRecords() { this.talk?.withoutRecords(); }

  /** Nothing of the project may leave this Mac any more. */
  stayHere() { this.talk?.finish('here'); }

  close() {
    this.talk?.finish('stopped');
  }
}
