import type { LiveServerMessage, Session } from '@google/genai/web';
import {
  isLikelyMeetQuestion,
  isProactiveSkip,
  type RoomMiraVoicePhase,
} from '@tuturuuu/realtime/meet';
import type { SpokenMiraReplies } from './spoken-replies';
import { encodeSfuPcm, toSfuPcm } from './sfu-pcm';

/**
 * Silence that ends a spoken turn. Shorter windows split natural mid-sentence
 * pauses into a partial question and an orphaned remainder.
 */
export const ROOM_VOICE_SILENCE_MS = 1000;
/**
 * Consecutive voiced 20 ms frames from one microphone that count as someone
 * taking the floor. Clicks, coughs and speaker echo stay below it, so they
 * neither cut Mira off nor cancel a held spoken answer.
 */
export const ROOM_VOICE_SUSTAINED_FRAMES = 15;
const MAX_TURN_INPUT_MS = 22_000;
/** Speech kept while Mira is still answering, replayed as the next turn. */
const MAX_HELD_BYTES = 16_000 * 2 * 8;
const MAX_OUTPUT_BYTES = 24_000 * 2 * 24;
const MAX_INPUT_BYTES = 16_000 * 2 * 120;
const MAX_AUDIO_PART_B64_CHARS = 512_000;
const LEVEL_THROTTLE_MS = 400;
const WAKE_FOLLOW_UP_MS = 10_000;
/** After Mira answers someone, their next turn continues the conversation. */
const CONVERSATION_FOLLOW_UP_MS = 12_000;
const SFU_FRAME_BYTES = 3840;
const SFU_FRAME_TIMESTAMP_STEP = 960;

export type RoomVoiceActivity = {
  phase: RoomMiraVoicePhase;
  inputLevel: number;
  source?: string;
};

/** Mira as transcribed: Mira, Mi ra, Mi-ra, Myra, Meera, Mirra, Mirah. */
const MIRA_NAME = String.raw`m(?:[iíìỉĩịy]|ee|ea)[\s-]?r{1,2}ah?`;
const MIRA_WAKE = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}])${MIRA_NAME}(?:$|[^\p{L}\p{N}])`,
  'iu'
);
const MIRA_STANDALONE_WAKE = new RegExp(
  String.raw`^(?:(?:hey|hi|hello|ok|okay|này|ê|chào)[\s,]+)?${MIRA_NAME}(?:[\s,]+(?:ơi|hey|à))?[\s\p{P}]*$`,
  'iu'
);

export function containsMiraWake(text: string) {
  return MIRA_WAKE.test(text.normalize('NFKC'));
}

function isStandaloneWake(text: string) {
  return MIRA_STANDALONE_WAKE.test(text.normalize('NFKC').trim());
}

function meanAbsAmplitude(pcm: Uint8Array) {
  if (pcm.length < 2) return 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let energy = 0;
  const samples = Math.floor(pcm.length / 2);
  for (let index = 0; index < samples * 2; index += 2)
    energy += Math.abs(view.getInt16(index, true));
  return energy / samples;
}

export function speechLevel(pcm: Uint8Array) {
  const mean = meanAbsAmplitude(pcm);
  return Math.min(100, Math.round((mean / 6000) * 100));
}

export function containsSpeech(pcm: Uint8Array) {
  return meanAbsAmplitude(pcm) > 380;
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

type VoiceTurn = {
  source: string;
  started: number;
  generation: number;
  phase: 'input' | 'response';
  heard: string;
  transcriptFinished: boolean;
  speakerLabel?: string;
  mixedTranscript?: true;
  spokenFence?: string;
  addressedByWake: boolean;
  caption: string;
  audio: Uint8Array[];
  bytes: number;
};

/** Speech that arrived while it could not be sent, kept for the next turn. */
type HeldInput = {
  source: string;
  frames: { pcm: Uint8Array; voiced: boolean }[];
  bytes: number;
  /** The consent fence when the speech was captured, not when replayed. */
  fence?: string;
  /** Someone took the floor, not just a click or a cough. */
  sustained?: true;
  /** The asker kept talking after a pause; their partial turn was dropped. */
  continues?: VoiceTurn;
};

/** A single speaker holds the floor. Audio queued for a reply stays in memory. */
export class RoomVoiceTurn {
  private turn?: VoiceTurn;
  private ambiguousTranscript = false;
  private pendingWake?: { source: string; expiresAt: number };
  private silence?: ReturnType<typeof setTimeout>;
  private playbackSource?: string;
  private playbackStep?: () => void;
  private playbackSuspended = false;
  private playback?: ReturnType<typeof setTimeout>;
  private inputBytes = 0;
  private generation = 0;
  private speaking = false;
  private readonly voicedRuns = new Map<string, number>();
  private held?: HeldInput;
  private phase: RoomMiraVoicePhase = 'listening';
  private lastLevelAt = 0;
  private packetSequence = 0;
  private packetTimestamp = 0;

  constructor(
    private readonly session: Pick<Session, 'sendRealtimeInput' | 'close'>,
    private readonly current: () => boolean,
    private readonly mode: () => 'addressed' | 'proactive',
    private readonly output: (packet: Uint8Array) => boolean,
    private readonly caption: (
      text: string | undefined,
      speaking: boolean,
      activity?: RoomVoiceActivity
    ) => void,
    private readonly stop: () => void,
    private readonly spoken?: SpokenMiraReplies
  ) {}

  private emitActivity(
    phase: RoomMiraVoicePhase,
    inputLevel: number,
    text?: string,
    source?: string
  ) {
    this.phase = phase;
    this.caption(text, phase === 'speaking', {
      phase,
      inputLevel,
      ...(source ? { source } : {}),
    });
  }

  /**
   * True from a turn's activityEnd until the provider completes its reply,
   * including the gap before the provider sends its first frame.
   */
  get awaitingResponse() {
    return this.turn?.phase === 'response';
  }

  push(source: string, pcm: Uint8Array, now: number) {
    if (!this.current()) return;
    const voiced = containsSpeech(pcm);
    const run = voiced ? (this.voicedRuns.get(source) ?? 0) + 1 : 0;
    this.voicedRuns.set(source, run);
    const sustained = run >= ROOM_VOICE_SUSTAINED_FRAMES;
    if (sustained) {
      this.spoken?.cancel();
      if (this.speaking) this.clearPlayback();
    }
    const turn = this.turn;
    if (turn?.phase === 'response') {
      // Mira is still answering. Other people talking do not discard that
      // answer; their speech is kept and becomes the next turn.
      this.hold(source, pcm, voiced, sustained);
      if (
        sustained &&
        source === turn.source &&
        this.held?.source === source &&
        !this.held.continues
      ) {
        // The asker paused and kept going: answer the whole question.
        turn.generation = -1;
        this.held.continues = turn;
      }
      return;
    }
    this.accept(source, pcm, voiced, now);
  }

  private hold(
    source: string,
    pcm: Uint8Array,
    voiced: boolean,
    sustained: boolean
  ) {
    if (!this.held) {
      if (!voiced) return;
      this.held = {
        source,
        frames: [],
        bytes: 0,
        fence: this.spoken?.fence(source),
      };
    }
    const held = this.held;
    if (held.source !== source || held.bytes + pcm.length > MAX_HELD_BYTES)
      return;
    held.frames.push({ pcm, voiced });
    held.bytes += pcm.length;
    if (sustained) held.sustained = true;
  }

  /** Sends speech kept while Mira was answering as the next turn. */
  private replayHeld() {
    const held = this.held;
    if (!held || !this.current()) return;
    if (this.turn && this.turn.phase === 'response') return;
    if (this.turn && this.turn.source !== held.source) return;
    this.held = undefined;
    // Someone talking after the question still means the room took it up.
    if (held.sustained) this.spoken?.cancel();
    const previous = held.continues;
    if (
      previous &&
      (previous.addressedByWake || containsMiraWake(previous.heard))
    )
      this.pendingWake = {
        source: held.source,
        expiresAt: Date.now() + WAKE_FOLLOW_UP_MS,
      };
    const now = Date.now();
    for (const { pcm, voiced } of held.frames)
      this.accept(held.source, pcm, voiced, now, held);
  }

  private accept(
    source: string,
    pcm: Uint8Array,
    voiced: boolean,
    now: number,
    held?: HeldInput
  ) {
    const level = voiced ? Math.max(12, speechLevel(pcm)) : 0;
    let turn = this.turn;
    if (!turn) {
      if (!voiced) return;
      const followUp =
        this.pendingWake?.source === source &&
        this.pendingWake.expiresAt > Date.now();
      turn = {
        source,
        started: now,
        phase: 'input',
        generation: ++this.generation,
        heard: '',
        transcriptFinished: false,
        // Replayed speech may only post under the fence it was captured
        // with; a consent granted or renewed since then does not cover it.
        spokenFence: held
          ? held.fence && held.fence === this.spoken?.fence(source)
            ? held.fence
            : undefined
          : this.spoken?.fence(source),
        // Talking back while Mira answers you continues that conversation.
        addressedByWake:
          followUp || (this.speaking && this.playbackSource === source),
        caption: '',
        audio: [],
        bytes: 0,
      };
      if (this.pendingWake?.source === source) this.pendingWake = undefined;
      this.turn = turn;
      this.session.sendRealtimeInput({ activityStart: {} });
    }
    if (turn.source !== source) return;
    if (now - turn.started >= MAX_TURN_INPUT_MS) return this.endInput(turn);
    this.inputBytes += pcm.length;
    if (this.inputBytes > MAX_INPUT_BYTES) return this.stop();
    // Inputs are one small SFU packet at a time.
    this.session.sendRealtimeInput({
      audio: {
        data: toBase64(pcm),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
    if (voiced) {
      if (
        this.phase !== 'hearing-you' ||
        now - this.lastLevelAt >= LEVEL_THROTTLE_MS
      ) {
        this.lastLevelAt = now;
        this.emitActivity('hearing-you', level, undefined, source);
      }
      this.armSilence(turn);
    }
  }

  private armSilence(turn: VoiceTurn) {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => {
      // A billing settlement lapses the lease briefly. Ending the turn then
      // would drop the question; it ends once playback resumes instead.
      if (this.playbackSuspended) return this.armSilence(turn);
      this.endInput(turn);
    }, ROOM_VOICE_SILENCE_MS);
  }

  private endInput(turn: VoiceTurn) {
    if (this.turn !== turn || turn.phase !== 'input') return;
    if (!this.current()) turn.generation = -1;
    turn.phase = 'response';
    clearTimeout(this.silence);
    this.silence = setTimeout(this.stop, 18_000);
    this.session.sendRealtimeInput({ activityEnd: {} });
    this.emitActivity('listening', 0, undefined, turn.source);
    if (turn.generation === this.generation && this.current()) {
      this.emitActivity('thinking', 0);
    }
  }

  message(message: Pick<LiveServerMessage, 'serverContent'>) {
    const content = message.serverContent;
    const turn = this.turn;
    if (!content || !turn) return;
    turn.transcriptFinished ||= content.inputTranscription?.finished === true;
    const speaker = content.inputTranscription?.speakerLabel;
    if (speaker) {
      if (turn.speakerLabel && turn.speakerLabel !== speaker)
        turn.mixedTranscript = true;
      turn.speakerLabel = speaker;
    }
    // A dropped turn still keeps what was heard: a continuation inherits
    // whether the asker had addressed Mira.
    if (content.inputTranscription?.text)
      turn.heard = (turn.heard + content.inputTranscription.text).slice(-2_000);
    if (
      (!this.current() && !this.playbackSuspended) ||
      turn.generation !== this.generation
    ) {
      if (content.turnComplete) {
        this.ambiguousTranscript ||= !turn.transcriptFinished;
        clearTimeout(this.silence);
        this.turn = undefined;
        if (this.current() && !this.speaking && this.phase !== 'listening') {
          this.emitActivity('listening', 0);
        }
        this.replayHeld();
      }
      return;
    }
    if (turn.phase !== 'response') return;
    if (content.outputTranscription?.text)
      turn.caption = (turn.caption + content.outputTranscription.text).slice(
        -500
      );
    for (const part of content.modelTurn?.parts ?? []) {
      const data = part.inlineData;
      if (!data?.mimeType?.startsWith('audio/pcm') || !data.data) continue;
      if (data.data.length > MAX_AUDIO_PART_B64_CHARS) return this.stop();
      if (turn.bytes >= MAX_OUTPUT_BYTES) continue;
      const pcm = Uint8Array.from(atob(data.data), (char) =>
        char.charCodeAt(0)
      );
      const remaining = MAX_OUTPUT_BYTES - turn.bytes;
      const clipped =
        pcm.length > remaining
          ? pcm.subarray(0, remaining - (remaining % 2))
          : pcm;
      if (!clipped.length) continue;
      turn.bytes += clipped.length;
      const stereo = toSfuPcm(clipped);
      if (!stereo) return this.stop();
      for (let offset = 0; offset < stereo.length; offset += SFU_FRAME_BYTES) {
        const frame = stereo.subarray(offset, offset + SFU_FRAME_BYTES);
        this.packetSequence = (this.packetSequence + 1) >>> 0;
        const ts = this.packetTimestamp;
        this.packetTimestamp =
          (this.packetTimestamp + SFU_FRAME_TIMESTAMP_STEP) >>> 0;
        turn.audio.push(encodeSfuPcm(frame, this.packetSequence, ts));
      }
    }
    if (!content.turnComplete) return;
    clearTimeout(this.silence);
    this.turn = undefined;
    this.complete(turn);
  }

  private decide(turn: VoiceTurn) {
    const mayPostSpokenReply =
      turn.transcriptFinished &&
      !turn.mixedTranscript &&
      !this.ambiguousTranscript;
    // An unfinished provider transcript can arrive during a later speaker's
    // turn. Keep spoken posting fenced until this provider connection ends.
    this.ambiguousTranscript ||= !turn.transcriptFinished;
    const wakeOnly =
      this.mode() === 'addressed' && isStandaloneWake(turn.heard);
    if (wakeOnly && this.current() && turn.generation === this.generation)
      this.pendingWake = {
        source: turn.source,
        expiresAt: Date.now() + WAKE_FOLLOW_UP_MS,
      };
    if (
      turn.generation !== this.generation ||
      wakeOnly ||
      (this.mode() === 'addressed' &&
        !turn.addressedByWake &&
        !containsMiraWake(turn.heard))
    ) {
      if (this.current() && !this.speaking && this.phase !== 'listening') {
        this.emitActivity('listening', 0);
      }
      return;
    }
    if (
      mayPostSpokenReply &&
      this.mode() === 'proactive' &&
      !containsMiraWake(turn.heard) &&
      isLikelyMeetQuestion(turn.heard) &&
      turn.spokenFence &&
      !isProactiveSkip(turn.caption) &&
      !/^no[ _]+answer[.!]?$/iu.test(turn.caption.trim()) &&
      this.spoken?.stage({
        source: turn.source,
        fence: turn.spokenFence,
        startedAt: turn.started,
        caption: turn.caption,
      })
    ) {
      this.emitActivity('listening', 0);
      return;
    }
    if (turn.audio.length) this.play(turn);
    else if (this.current() && !this.speaking)
      this.emitActivity('listening', 0);
  }

  /** Decides what a completed turn does, then lets held speech go next. */
  private complete(turn: VoiceTurn) {
    this.decide(turn);
    this.replayHeld();
  }

  private play(turn: VoiceTurn) {
    let offset = 0;
    this.clearPlayback(false);
    this.playbackSource = turn.source;
    const write = () => {
      if (this.playbackSuspended) return;
      const packet = turn.audio[offset++];
      if (this.current() && !packet)
        this.pendingWake = {
          source: turn.source,
          expiresAt: Date.now() + CONVERSATION_FOLLOW_UP_MS,
        };
      if (!this.current() || !packet) return this.clearPlayback();
      if (!this.output(packet)) {
        this.clearPlayback(false);
        this.emitActivity('listening', 0);
        return;
      }
      if (!this.speaking) {
        this.speaking = true;
        this.emitActivity('speaking', 0, turn.caption || undefined);
      }
      this.playback = setTimeout(write, 20);
    };
    this.playbackStep = write;
    write();
  }

  suspendPlayback() {
    this.playbackSuspended = true;
    clearTimeout(this.playback);
  }

  resumePlayback() {
    if (!this.playbackSuspended || !this.current()) return;
    this.playbackSuspended = false;
    this.playbackStep?.();
  }

  private clearPlayback(announce = true) {
    clearTimeout(this.playback);
    if (this.speaking && announce) this.emitActivity('listening', 0);
    this.speaking = false;
    this.playbackSource = undefined;
    this.playbackStep = undefined;
  }

  dropSource(source: string) {
    this.spoken?.cancel(source);
    this.voicedRuns.delete(source);
    if (this.held?.source === source) this.held = undefined;
    if (this.pendingWake?.source === source) this.pendingWake = undefined;
    if (this.playbackSource === source) this.clearPlayback();
    if (this.turn?.source !== source) return;
    this.turn.generation = -1;
    this.endInput(this.turn);
  }

  pause() {
    this.spoken?.cancel();
    this.pendingWake = undefined;
    this.held = undefined;
    this.clearPlayback();
    if (!this.turn) return;
    this.turn.generation = -1;
    this.endInput(this.turn);
  }

  close() {
    this.spoken?.cancel();
    this.pendingWake = undefined;
    this.held = undefined;
    clearTimeout(this.silence);
    this.clearPlayback(false);
    this.turn = undefined;
    this.session.close();
  }
}
