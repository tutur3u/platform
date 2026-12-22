import { randomUUID } from 'node:crypto';
import { LumenError } from '../errors';
import type { TokenUsage } from '../generate/ai-logging';
import { redact } from '../secrets/redact';
import type { LiveConnector, LiveMessage, LiveOptions, LiveUpstream } from './gemini-live';
import { LIVE_CHUNK_BYTES, LIVE_INPUT_RATE, LIVE_MAX_MS, type LiveEndReason, type LiveEvent } from './types';

export interface LiveLimits {
  connectMs: number;
  maxMs: number;
  /** How long a talk stays open without audio from the page: a closed or frozen tab. */
  idleMs: number;
  /** The same while muted. Google closes a silent connection after 120 seconds. */
  mutedMs: number;
  pingMs: number;
  /** Reply audio the page has not read yet. */
  backlogBytes: number;
}

export const LIVE_LIMITS: LiveLimits = {
  connectMs: 15_000, maxMs: LIVE_MAX_MS, idleMs: 20_000, mutedMs: 90_000, pingMs: 20_000, backlogBytes: 16 * 1024 * 1024,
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
}

const count = (value: number | undefined) => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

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
  private turnUsage?: LiveMessage['usageMetadata'];
  private readonly usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  private reported = false;

  constructor(private readonly limits: LiveLimits, private readonly onEnd: (report: LiveReport) => void) {}

  open(connector: LiveConnector, options: LiveOptions, signal?: AbortSignal) {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => { this.controller = controller; },
      cancel: () => this.finish('stopped'),
    }, new ByteLengthQueuingStrategy({ highWaterMark: this.limits.backlogBytes }));
    signal?.addEventListener('abort', () => this.finish('stopped'), { once: true });
    if (signal?.aborted) this.finish('stopped');
    else void this.connect(connector, options);
    return stream;
  }

  private async connect(connector: LiveConnector, options: LiveOptions) {
    this.after('connect', this.limits.connectMs, () => this.fail('provider_timeout'));
    try {
      const upstream = await connector(options, {
        onMessage: (message) => this.message(message),
        onClose: (code) => (code ? this.fail(code) : this.finish('closed')),
      });
      // The page left, or the wait ran out, while Google was answering.
      if (this.ended) return close(upstream);
      this.upstream = upstream;
      this.connectedAt = Date.now();
      this.clear('connect');
      this.after('limit', this.limits.maxMs, () => this.finish('limit'));
      this.awake(this.limits.idleMs);
      this.ping();
      this.send({ type: 'ready', id: this.id, limitMs: this.limits.maxMs });
    } catch (error) {
      this.fail(error instanceof LumenError ? error.code : 'provider_error');
    }
  }

  audio(seq: unknown, data: unknown) {
    if (this.ended || !this.upstream) throw new LumenError('voice_ended', 409);
    if (seq !== this.nextSeq || typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new LumenError('invalid_request');
    const bytes = Buffer.from(data, 'base64').length;
    if (!bytes || bytes % 2 || bytes > LIVE_CHUNK_BYTES) throw new LumenError('invalid_request');
    const seconds = (Date.now() - this.connectedAt) / 1000;
    if (this.received + bytes > (seconds + BURST_SECONDS) * BYTES_PER_SECOND) throw new LumenError('request_too_large', 413);
    this.nextSeq += 1;
    this.received += bytes;
    this.awake(this.limits.idleMs);
    this.forward((upstream) => upstream.sendAudio(data));
  }

  mute() {
    if (this.ended || !this.upstream) throw new LumenError('voice_ended', 409);
    this.awake(this.limits.mutedMs);
    this.forward((upstream) => upstream.endAudio());
  }

  finish(reason: LiveEndReason) {
    this.end(reason, { type: 'end', reason });
  }

  private fail(code: string) {
    this.end(code, { type: 'error', code });
  }

  /** Never throws: the SDK calls it where an error would be an unhandled rejection. */
  private message(message: LiveMessage) {
    if (this.ended) return;
    const content = message.serverContent;
    if (message.usageMetadata) this.turnUsage = message.usageMetadata;
    if (content?.interrupted) this.send({ type: 'interrupted' });
    if (content?.inputTranscription?.text) this.send({ type: 'heard', text: redact(content.inputTranscription.text) });
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) this.send({ type: 'audio', data: part.inlineData.data });
    }
    if (content?.outputTranscription?.text) this.send({ type: 'said', text: redact(content.outputTranscription.text) });
    if (content?.turnComplete) {
      this.addUsage();
      this.send({ type: 'turn' });
    }
    if (message.goAway) this.finish('limit');
  }

  /** Google reports usage per turn, updating it while the turn runs: only the last report counts. */
  private addUsage() {
    const turn = this.turnUsage;
    if (!turn) return;
    this.turnUsage = undefined;
    this.reported = true;
    const input = count(turn.promptTokenCount) + count(turn.toolUsePromptTokenCount);
    const output = count(turn.responseTokenCount) + count(turn.thoughtsTokenCount);
    this.usage.inputTokens += input;
    this.usage.outputTokens += output;
    this.usage.totalTokens += count(turn.totalTokenCount) || input + output;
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

  private end(outcome: string, last: LiveEvent) {
    if (this.ended) return;
    this.ended = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    if (this.upstream) close(this.upstream);
    this.addUsage();
    this.send(last);
    try {
      this.controller?.close();
    } catch {
      // Already cancelled by the page.
    }
    this.onEnd({
      usage: this.reported ? this.usage : {}, connected: this.connectedAt > 0,
      durationMs: this.connectedAt ? Date.now() - this.connectedAt : 0, outcome,
    });
  }

  private awake(ms: number) {
    this.after('idle', ms, () => this.finish('idle'));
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

  constructor(private readonly connector: LiveConnector, private readonly limits: LiveLimits = LIVE_LIMITS) {}

  async start(
    prepare: () => Promise<LiveOptions>, onEnd: (report: LiveReport) => void, signal?: AbortSignal
  ): Promise<ReadableStream<Uint8Array>> {
    if (this.talk || this.starting) throw new LumenError('voice_busy', 409);
    this.starting = true;
    try {
      const options = await prepare();
      if (signal?.aborted) throw new LumenError('cancelled', 499);
      const talk: LiveTalk = new LiveTalk(this.limits, (report) => {
        if (this.talk === talk) this.talk = undefined;
        onEnd(report);
      });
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

  close() {
    this.talk?.finish('stopped');
  }
}
