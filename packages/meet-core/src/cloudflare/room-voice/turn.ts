import type { LiveServerMessage, Session } from '@google/genai/web';
import { encodeSfuPcm, toSfuPcm } from './sfu-pcm';

export const ROOM_VOICE_SILENCE_MS = 700;
const MAX_TURN_INPUT_MS = 22_000;
const MAX_OUTPUT_BYTES = 24_000 * 2 * 14;
const MAX_INPUT_BYTES = 16_000 * 2 * 120;

export function containsMiraWake(text: string) {
  return /(?:^|[^\p{L}\p{N}])mira(?:$|[^\p{L}\p{N}])/iu.test(
    text.normalize('NFKC')
  );
}

export function containsSpeech(pcm: Uint8Array) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let energy = 0;
  for (let index = 0; index < pcm.length; index += 2)
    energy += Math.abs(view.getInt16(index, true));
  return energy / (pcm.length / 2) > 380;
}

type VoiceTurn = {
  source: string;
  started: number;
  generation: number;
  phase: 'input' | 'response';
  heard: string;
  caption: string;
  audio: Uint8Array[];
  bytes: number;
};

/** A single speaker holds the floor. Audio queued for a reply stays in memory. */
export class RoomVoiceTurn {
  private turn?: VoiceTurn;
  private silence?: ReturnType<typeof setTimeout>;
  private playback?: ReturnType<typeof setTimeout>;
  private inputBytes = 0;
  private generation = 0;
  private speaking = false;

  constructor(
    private readonly session: Pick<Session, 'sendRealtimeInput' | 'close'>,
    private readonly current: () => boolean,
    private readonly mode: () => 'addressed' | 'proactive',
    private readonly output: (packet: Uint8Array) => void,
    private readonly caption: (
      text: string | undefined,
      speaking: boolean
    ) => void,
    private readonly stop: () => void
  ) {}

  push(source: string, pcm: Uint8Array, now: number) {
    if (!this.current()) return;
    const voiced = containsSpeech(pcm);
    let turn = this.turn;
    if (voiced && this.speaking) this.clearPlayback();
    if (turn?.phase === 'response') {
      // Finish or interrupt the current generation before taking new input.
      // Dropping its buffer keeps open speech from turning into an audible reply.
      if (voiced) turn.generation = -1;
      return;
    }
    if (!turn) {
      if (!voiced) return;
      turn = {
        source,
        started: now,
        phase: 'input',
        generation: ++this.generation,
        heard: '',
        caption: '',
        audio: [],
        bytes: 0,
      };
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
        data: btoa(String.fromCharCode(...pcm)),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
    if (voiced) {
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
    clearTimeout(this.silence);
    this.silence = setTimeout(this.stop, 18_000);
    this.session.sendRealtimeInput({ activityEnd: {} });
  }

  message(message: Pick<LiveServerMessage, 'serverContent'>) {
    const content = message.serverContent;
    const turn = this.turn;
    if (!content || !turn) return;
    if (!this.current() || turn.generation !== this.generation) {
      if (content.turnComplete) {
        clearTimeout(this.silence);
        this.turn = undefined;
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
      if (data.data.length > 120_000) return this.stop();
      const pcm = Uint8Array.from(atob(data.data), (char) =>
        char.charCodeAt(0)
      );
      turn.bytes += pcm.length;
      if (turn.bytes > MAX_OUTPUT_BYTES) return this.stop();
      const stereo = toSfuPcm(pcm);
      if (!stereo) return this.stop();
      for (let offset = 0; offset < stereo.length; offset += 3840)
        turn.audio.push(encodeSfuPcm(stereo.subarray(offset, offset + 3840)));
    }
    if (!content.turnComplete) return;
    clearTimeout(this.silence);
    this.turn = undefined;
    if (
      turn.generation !== this.generation ||
      !turn.audio.length ||
      (this.mode() !== 'proactive' && !containsMiraWake(turn.heard))
    )
      return;
    this.play(turn);
  }

  private play(turn: VoiceTurn) {
    let offset = 0;
    this.clearPlayback();
    this.speaking = true;
    this.caption(turn.caption || undefined, true);
    const write = () => {
      const packet = turn.audio[offset++];
      if (!this.current() || !packet) return this.clearPlayback();
      this.output(packet);
      this.playback = setTimeout(write, 20);
    };
    write();
  }

  private clearPlayback() {
    clearTimeout(this.playback);
    if (this.speaking) this.caption(undefined, false);
    this.speaking = false;
  }

  pause() {
    this.clearPlayback();
    if (!this.turn) return;
    this.turn.generation = -1;
    this.endInput(this.turn);
  }

  close() {
    clearTimeout(this.silence);
    this.clearPlayback();
    this.turn = undefined;
    this.session.close();
  }
}
