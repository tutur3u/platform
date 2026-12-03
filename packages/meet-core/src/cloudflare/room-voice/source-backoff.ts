import { roomVoiceErrorClass } from './end-reason';

export const SOURCE_RETRY_MS = 10_000;
export const SOURCE_RETRY_MAX_MS = 60_000;

/**
 * The room or media service refused one person's microphone track: 409 when
 * the room no longer lists it, 502 when the media service could not open it.
 * Either belongs to that person, not to Mira's session.
 */
export function isSourceAdapterRefusal(error: unknown) {
  return (
    error instanceof Error && /^live_room_(?:409|502)$/u.test(error.message)
  );
}

/**
 * Parks sources whose adapter was refused so the rest of the room keeps
 * Mira. Each refusal doubles the wait, capped, and every retry still spends
 * one of the session's bounded adapter claims.
 */
export class RoomVoiceSourceBackoff {
  private readonly parkedUntil = new Map<string, number>();
  private readonly refusals = new Map<string, number>();

  isParked(key: string, now = Date.now()) {
    const until = this.parkedUntil.get(key);
    return until !== undefined && now < until;
  }

  refuse(key: string, error: unknown, now = Date.now()) {
    const count = (this.refusals.get(key) ?? 0) + 1;
    this.refusals.set(key, count);
    this.parkedUntil.set(
      key,
      now + Math.min(SOURCE_RETRY_MS * 2 ** (count - 1), SOURCE_RETRY_MAX_MS)
    );
    console.warn('Meet room voice source refused', {
      errorClass: roomVoiceErrorClass(error),
      refusals: count,
    });
  }

  /** A source the room no longer allows starts over if it comes back. */
  forget(keys: Iterable<string>) {
    const keep = new Set(keys);
    for (const key of [...this.parkedUntil.keys()])
      if (!keep.has(key)) {
        this.parkedUntil.delete(key);
        this.refusals.delete(key);
      }
  }

  clear() {
    this.parkedUntil.clear();
    this.refusals.clear();
  }
}
