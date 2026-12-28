import type { ChatObservation } from '../../chat/types';
import { LIVE_CHUNK_BYTES, LIVE_INPUT_RATE, type LiveEndReason, type LiveEvent, type Lookup, type LookupRoom, type TalkStyle, type VoiceName } from '../../voice/types';
import { ApiError, api, apiStream } from '../api';
import type { Language } from '../i18n';
import type { Instead } from './microphones';
import { openMicrophone, Player, whenHidden } from './voice-audio';
import { encodeBase64, joinPcm, pcmBytes } from './voice-pcm';
import { withLookup } from './live-records';
import { addSpeech, type SpokenTurn } from './voice-transcript';

export interface CallState {
  phase: 'idle' | 'connecting' | 'live' | 'ended';
  turns: SpokenTurn[];
  muted: boolean;
  speaking: boolean;
  /** Google cannot hear the person right now. Lumen is connecting again. */
  away: boolean;
  /** Whether Gemini may look things up right now. */
  records: boolean;
  lookups: Lookup[];
  lookupRoom?: LookupRoom;
  /** In US dollars, from Google's list prices. */
  cost?: number;
  /** The talk belongs to its chat, also after lookups were turned off. */
  saves: boolean;
  /** Exchanges that stand in the chat. */
  saved: number;
  unsaved?: boolean;
  endsAt?: number;
  /** Another microphone than the chosen one listens. */
  instead?: Instead;
  reason?: LiveEndReason | 'hidden' | 'covered';
  error?: unknown;
}

export const IDLE_CALL: CallState = { phase: 'idle', turns: [], muted: false, speaking: false, away: false, records: false, lookups: [], saves: false, saved: 0 };

/** About 40 ms of audio per request, as Google advises. More goes in one when the last request is still under way. */
const SEND_SAMPLES = LIVE_INPUT_RATE / 25;
const MAX_SAMPLES = LIVE_CHUNK_BYTES / 2;
/** Audio waiting for a stalled local server before the call is given up. */
const MAX_WAITING = LIVE_INPUT_RATE * 6;

/** How long the page waits for the last answer to be saved after the person ends a talk. */
const SAVE_MS = 3_000;

/** One talk with Gemini Live through the local server. A call is used once. */
export class VoiceCall {
  private readonly controller = new AbortController();
  /** Released first: a talk that is being saved no longer listens. */
  private readonly microphone = new AbortController();
  private state = IDLE_CALL;
  private context?: AudioContext;
  private player?: Player;
  private id = '';
  private replying = false;
  private skipping = false;
  /** The newest question. */
  private asked = -1;
  private queue: Int16Array[] = [];
  private waiting = 0;
  private seq = 0;
  private sending = false;
  private muteDue = false;
  private stopWatching = () => {};
  /** Why the talk ends, while its last answer is being saved. */
  private leaving?: CallState['reason'];
  private saving?: ReturnType<typeof setTimeout>;

  constructor(private readonly onState: (state: CallState) => void, private readonly onLevel: (level: number) => void) {}

  /** Call from the click that the user consents with. */
  async start(choice: { voice: VoiceName; language: Language; style?: TalkStyle; chat?: { id: string; observed: ChatObservation } }) {
    const { signal } = this.controller;
    this.set({ phase: 'connecting' });
    this.stopWatching = whenHidden((why) => this.stop(why));
    try {
      this.context = new AudioContext();
      this.player = new Player(this.context, (speaking) => this.set({ speaking }), choice.style === 'natural');
      // The microphone comes first: without it, no paid connection is opened.
      await openMicrophone(this.context, this.microphone.signal, {
        onAudio: (pcm, level) => this.capture(pcm, level),
        onLost: () => this.end({ error: new ApiError('voice_mic_failed') }),
        onInstead: (instead) => this.set({ instead }),
      });
      await apiStream<LiveEvent>('/api/voice/live', {
        body: { consent: true, ...choice }, signal, onEvent: (event) => this.receive(event),
      });
      this.end(this.leaving ? { reason: this.leaving } : { error: new ApiError('offline') });
    } catch (error) {
      this.end(this.leaving ? { reason: this.leaving } : { error });
    }
  }

  stop(reason: CallState['reason'] = 'stopped') {
    if (this.state.phase !== 'live' || !this.state.saves) return this.end({ reason });
    if (this.leaving) return;
    this.leaving = reason;
    this.quiet();
    this.set({ speaking: false });
    this.saving = setTimeout(() => this.end({ reason }), SAVE_MS);
    void api(`/api/voice/live/${this.id}/stop`, { method: 'POST' }).catch(() => this.end({ reason }));
  }

  /** Nothing is heard, sent or played from here on. */
  private quiet() {
    this.microphone.abort();
    this.player?.stop();
    this.queue = [];
    this.waiting = 0;
    this.muteDue = false;
    this.onLevel(0);
  }

  mute(muted: boolean) {
    if (this.state.phase !== 'live' || this.leaving) return;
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
      this.set({ phase: 'live', endsAt: Date.now() + event.limitMs, records: event.records, saves: event.records });
    } else if (event.type === 'audio') {
      this.replying = true;
      if (!this.skipping && !this.leaving) this.player?.play(event.data);
    } else if (event.type === 'heard' || event.type === 'said') {
      // A new question. In a natural talk nothing else says that the reply was spoken over.
      if (event.type === 'heard' && event.exchange > this.asked) {
        this.asked = event.exchange;
        this.skipping = false;
        this.player?.giveWay();
      }
      this.set({ turns: addSpeech(this.state.turns, event.exchange, event.type === 'heard' ? 'user' : 'model', event.text) });
    } else if (event.type === 'interrupted' || event.type === 'turn') {
      if (event.type === 'interrupted') this.player?.stop();
      this.replying = false;
      this.skipping = false;
    } else if (event.type === 'lookup') this.set({ lookups: withLookup(this.state.lookups, event.lookup), lookupRoom: event.room });
    else if (event.type === 'records') this.set({ records: event.on });
    else if (event.type === 'link') this.set({ away: !event.up });
    else if (event.type === 'cost') this.set({ cost: event.usd });
    else if (event.type === 'saved') this.set({ saved: this.state.saved + 1 });
    else if (event.type === 'unsaved') this.set({ unsaved: true });
    else if (event.type === 'end') this.end({ reason: this.leaving ?? event.reason });
  }

  private capture(pcm: Int16Array, level: number) {
    // Nothing said before the connection is ready, or while muted, is kept or sent.
    if (this.state.phase !== 'live' || this.state.muted || this.leaving) return;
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
      if (!this.leaving && !(error instanceof ApiError && error.code === 'voice_ended')) this.end({ error });
    } finally {
      this.sending = false;
    }
  }

  private end(result: Pick<CallState, 'reason' | 'error'>) {
    if (this.state.phase === 'ended') return;
    this.stopWatching();
    clearTimeout(this.saving);
    this.quiet();
    // Closing the stream ends the talk; this says so at once even if that is noticed late.
    if (this.id) void api(`/api/voice/live/${this.id}/stop`, { method: 'POST' }).catch(() => {});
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
