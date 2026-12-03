import type { LiveServerMessage, Session } from '@google/genai/web';
import {
  isLikelyMeetQuestion,
  isProactiveSkip,
  type RoomMiraVoicePhase,
} from '@tuturuuu/realtime/meet';
import type { SpokenMiraReplies } from './spoken-replies';
import { encodeSfuPcm, toSfuPcm } from './sfu-pcm';

export const ROOM_VOICE_SILENCE_MS = 700;
const MAX_TURN_INPUT_MS = 22_000;
const MAX_OUTPUT_BYTES = 24_000 * 2 * 24;
const MAX_INPUT_BYTES = 16_000 * 2 * 120;
const MAX_AUDIO_PART_B64_CHARS = 512_000;
const BARGE_IN_FRAMES = 5;
const LEVEL_THROTTLE_MS = 400;
const WAKE_FOLLOW_UP_MS = 4000;
const SFU_FRAME_BYTES = 3840;
const SFU_FRAME_TIMESTAMP_STEP = 960;

export type RoomVoiceActivity = {
  phase: RoomMiraVoicePhase;
  inputLevel: number;
  source?: string;
};

export function containsMiraWake(text: string) {
  return /(?:^|[^\p{L}\p{N}])m[iíìỉĩị][\s-]?ra(?:$|[^\p{L}\p{N}])/iu.test(
    text.normalize('NFKC')
  );
}

function isStandaloneWake(text: string) {
  return /^m[iíìỉĩị][\s-]?ra(?:[\s,]+(?:ơi|hey))?[\s\p{P}]*$/iu.test(
    text.normalize('NFKC').trim()
  );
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
  private bargeInFrames = 0;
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
    if (voiced) this.spoken?.cancel();
    const level = voiced ? Math.max(12, speechLevel(pcm)) : 0;
    let turn = this.turn;
    if (this.speaking || turn?.phase === 'response') {
      if (voiced) {
        this.bargeInFrames += 1;
        if (this.bargeInFrames >= BARGE_IN_FRAMES) {
          this.bargeInFrames = 0;
          if (this.speaking) this.clearPlayback();
          if (turn?.phase === 'response') turn.generation = -1;
        }
      } else {
        this.bargeInFrames = 0;
      }
      if (turn?.phase === 'response') return;
    }
    if (!turn) {
      if (!voiced) return;
      this.bargeInFrames = 0;
      turn = {
        source,
        started: now,
        phase: 'input',
        generation: ++this.generation,
        heard: '',
        transcriptFinished: false,
        spokenFence: this.spoken?.fence(source),
        addressedByWake:
          this.pendingWake?.source === source &&
          this.pendingWake.expiresAt > Date.now(),
        caption: '',
        audio: [],
        bytes: 0,
      };
      this.pendingWake = undefined;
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
      clearTimeout(this.silence);
      this.silence = setTimeout(
        () => this.endInput(turn),
        ROOM_VOICE_SILENCE_MS
      );
    }
  }

  private endInput(turn: VoiceTurn) {
    if (this.turn !== turn || turn.phase !== 'input') return;
    if (!this.current()) turn.generation = -1;
    turn.phase = 'response';
    this.bargeInFrames = 0;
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
      }
      return;
    }
    if (content.inputTranscription?.text)
      turn.heard = (turn.heard + content.inputTranscription.text).slice(-2_000);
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

  private play(turn: VoiceTurn) {
    let offset = 0;
    this.clearPlayback(false);
    this.playbackSource = turn.source;
    this.bargeInFrames = 0;
    const write = () => {
      if (this.playbackSuspended) return;
      const packet = turn.audio[offset++];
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
    if (this.pendingWake?.source === source) this.pendingWake = undefined;
    if (this.playbackSource === source) this.clearPlayback();
    if (this.turn?.source !== source) return;
    this.turn.generation = -1;
    this.endInput(this.turn);
  }

  pause() {
    this.spoken?.cancel();
    this.pendingWake = undefined;
    this.clearPlayback();
    if (!this.turn) return;
    this.turn.generation = -1;
    this.endInput(this.turn);
  }

  close() {
    this.spoken?.cancel();
    this.pendingWake = undefined;
    clearTimeout(this.silence);
    this.clearPlayback(false);
    this.turn = undefined;
    this.session.close();
  }
}
