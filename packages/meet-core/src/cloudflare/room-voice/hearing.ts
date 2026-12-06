import type { RoomMiraVoiceEndReason } from '@tuturuuu/realtime/meet';

/**
 * How long a granted microphone may go without delivering a single frame
 * before Mira counts its audio connection as broken. The media service
 * sends frames continuously while a track is connected, silence included.
 */
export const ROOM_VOICE_MEDIA_MS = 15_000;

/**
 * What reached Mira's microphone sockets, kept apart from what Mira could
 * use. A quiet session ends as `idle` only when nobody spoke into a working
 * connection; speech Mira received but could not use, or a granted
 * microphone that delivered nothing, ends it as `connect`.
 */
export class RoomVoiceHearing {
  private lastSpeechAt = Number.NEGATIVE_INFINITY;
  private lastFrameAt = Number.NEGATIVE_INFINITY;
  private grantedSince?: number;
  private readonly counts = {
    frames: 0,
    speech: 0,
    unused: 0,
    playbackMissed: 0,
  };

  /** One frame arrived on a microphone socket. */
  frame(speech: boolean, used: boolean, now: number) {
    this.counts.frames += 1;
    this.lastFrameAt = now;
    if (!speech) return;
    this.counts.speech += 1;
    this.lastSpeechAt = now;
    if (!used) this.counts.unused += 1;
  }

  /** Whether the room currently grants Mira any microphone. */
  granted(any: boolean, now: number) {
    if (!any) this.grantedSince = undefined;
    else this.grantedSince ??= now;
  }

  /** A reply was ready but Mira's playback connection was not open. */
  playbackMissed() {
    this.counts.playbackMissed += 1;
  }

  /** Why a session with no usable sound for `idleMs` ends. */
  quietReason(now: number, idleMs: number): RoomMiraVoiceEndReason {
    if (now - this.lastSpeechAt < idleMs) return 'connect';
    if (
      this.grantedSince !== undefined &&
      now - this.grantedSince >= ROOM_VOICE_MEDIA_MS &&
      now - this.lastFrameAt >= ROOM_VOICE_MEDIA_MS
    )
      return 'connect';
    return 'idle';
  }

  /** Counts only: no audio, identity or room data. */
  summary() {
    return { ...this.counts };
  }
}

/**
 * Sends one reply packet to Mira's playback socket. A packet with no open
 * socket is counted, so a reply nobody could hear shows in the session log.
 */
export function deliverRoomVoicePlayback(
  socket: Pick<WebSocket, 'readyState' | 'send'> | undefined,
  packet: Uint8Array,
  hearing: RoomVoiceHearing
) {
  if (socket?.readyState !== WebSocket.OPEN) {
    hearing.playbackMissed();
    return false;
  }
  socket.send(packet);
  return true;
}
