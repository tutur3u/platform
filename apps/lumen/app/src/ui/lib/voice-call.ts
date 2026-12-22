import { LIVE_CHUNK_BYTES, LIVE_INPUT_RATE, type LiveEndReason, type LiveEvent, type VoiceName } from '../../voice/types';
import { ApiError, api, apiStream } from '../api';
import type { Language } from '../i18n';
import { openMicrophone, Player, whenHidden } from './voice-audio';
import { encodeBase64, joinPcm, pcmBytes } from './voice-pcm';
import { addSpeech, nextExchange, type SpokenTurn } from './voice-transcript';

export interface CallState {
  phase: 'idle' | 'connecting' | 'live' | 'ended';
  turns: SpokenTurn[];
  muted: boolean;
  speaking: boolean;
  endsAt?: number;
  reason?: LiveEndReason | 'hidden';
  error?: unknown;
}

export const IDLE_CALL: CallState = { phase: 'idle', turns: [], muted: false, speaking: false };

/** About 100 ms of audio per request. */
const SEND_SAMPLES = LIVE_INPUT_RATE / 10;
const MAX_SAMPLES = LIVE_CHUNK_BYTES / 2;
/** Audio waiting for a stalled local server before the call is given up. */
const MAX_WAITING = LIVE_INPUT_RATE * 6;

/** One talk with Gemini Live through the local server. A call is used once. */
export class VoiceCall {
  private readonly controller = new AbortController();
  private state = IDLE_CALL;
  private context?: AudioContext;
  private player?: Player;
  private id = '';
  private exchange = 0;
  private replying = false;
  private skipping = false;
  private queue: Int16Array[] = [];
  private waiting = 0;
  private seq = 0;
  private sending = false;
  private muteDue = false;
  private stopWatching = () => {};

  constructor(private readonly onState: (state: CallState) => void, private readonly onLevel: (level: number) => void) {}

  /** Call from the click that the user consents with. */
  async start(choice: { voice: VoiceName; language: Language }) {
    const { signal } = this.controller;
    this.set({ phase: 'connecting' });
    this.stopWatching = whenHidden(() => this.stop('hidden'));
    try {
      this.context = new AudioContext();
      this.player = new Player(this.context, (speaking) => this.set({ speaking }));
      // The microphone comes first: without it, no paid connection is opened.
      await openMicrophone(this.context, signal, {
        onAudio: (pcm, level) => this.capture(pcm, level),
        onLost: () => this.end({ error: new ApiError('voice_mic_failed') }),
      });
      await apiStream<LiveEvent>('/api/voice/live', {
        body: { consent: true, ...choice }, signal, onEvent: (event) => this.receive(event),
      });
      this.end({ error: new ApiError('offline') });
    } catch (error) {
      this.end({ error });
    }
  }

  stop(reason: CallState['reason'] = 'stopped') {
    this.end({ reason });
  }

  mute(muted: boolean) {
    if (this.state.phase !== 'live') return;
    this.set({ muted });
    this.queue = [];
    this.waiting = 0;
    this.muteDue = muted;
    this.onLevel(0);
    void this.pump();
  }

  /** Silences the rest of the current reply. */
  hush() {
    this.player?.stop();
    this.skipping = this.replying;
  }

  private receive(event: LiveEvent) {
    if (this.state.phase === 'ended') return;
    if (event.type === 'ready') {
      this.id = event.id;
      this.set({ phase: 'live', endsAt: Date.now() + event.limitMs });
    } else if (event.type === 'audio') {
      this.replying = true;
      if (!this.skipping) this.player?.play(event.data);
    } else if (event.type === 'heard' || event.type === 'said') {
      this.set({ turns: addSpeech(this.state.turns, this.exchange, event.type === 'heard' ? 'user' : 'model', event.text) });
    } else if (event.type === 'interrupted' || event.type === 'turn') {
      if (event.type === 'interrupted') this.player?.stop();
      this.replying = false;
      this.skipping = false;
      this.exchange = nextExchange(this.state.turns, this.exchange);
    } else if (event.type === 'end') this.end({ reason: event.reason });
  }

  private capture(pcm: Int16Array, level: number) {
    // Nothing said before the connection is ready, or while muted, is kept or sent.
    if (this.state.phase !== 'live' || this.state.muted) return;
    this.onLevel(level);
    this.queue.push(pcm);
    this.waiting += pcm.length;
    if (this.waiting > MAX_WAITING) this.end({ error: new ApiError('offline') });
    else void this.pump();
  }

  /** One request at a time, so audio and mute reach the server in order. */
  private async pump() {
    if (this.sending) return;
    this.sending = true;
    const { signal } = this.controller;
    try {
      while (!signal.aborted && (this.muteDue || this.waiting >= SEND_SAMPLES)) {
        if (this.muteDue) {
          this.muteDue = false;
          await api(`/api/voice/live/${this.id}/mute`, { method: 'POST', signal });
          continue;
        }
        const all = joinPcm(this.queue);
        const rest = all.slice(MAX_SAMPLES);
        this.queue = rest.length ? [rest] : [];
        this.waiting = rest.length;
        const data = encodeBase64(pcmBytes(all.slice(0, MAX_SAMPLES)));
        await api(`/api/voice/live/${this.id}/audio`, { method: 'POST', body: { seq: this.seq++, data }, signal });
      }
    } catch (error) {
      // When the server ended the talk, its stream says why.
      if (!(error instanceof ApiError && error.code === 'voice_ended')) this.end({ error });
    } finally {
      this.sending = false;
    }
  }

  private end(result: Pick<CallState, 'reason' | 'error'>) {
    if (this.state.phase === 'ended') return;
    this.stopWatching();
    this.player?.stop();
    this.queue = [];
    this.waiting = 0;
    this.onLevel(0);
    // Closing the stream ends the talk; this says so at once even if that is noticed late.
    if (this.id) void api(`/api/voice/live/${this.id}/stop`, { method: 'POST' }).catch(() => {});
    // Also releases the microphone.
    this.controller.abort();
    void this.context?.close().catch(() => {});
    this.set({ phase: 'ended', speaking: false, ...result });
  }

  private set(change: Partial<CallState>) {
    if (this.state.phase === 'ended') return;
    this.state = { ...this.state, ...change };
    this.onState(this.state);
  }
}
