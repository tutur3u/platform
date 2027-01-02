import type { UpdateProgress } from '../../shared/updates.ts';

export type Meter = {
  /** So many more bytes are here, and their checksum is right. */
  checked(bytes: number): void;
  /** So many bytes have come in all. Nobody has checked them yet. */
  arrived(bytes: number): void;
  /** All of it is here and right. */
  finish(): void;
};

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

/**
 * Counts what has come of an update, for the person who waits. `total` is from
 * the signed offer. It only ever goes up, and what nobody has checked never makes
 * it whole. Nothing that is counted or told here can end an update, so no
 * decision about one may read it.
 */
export function createMeter(
  total: number,
  tell: (now: UpdateProgress) => void = () => {}
): Meter {
  let sure = 0;
  let done = -1;
  const reach = (bytes: number) => {
    if (bytes <= done) return;
    done = bytes;
    try {
      tell({ done, total });
    } catch {
      console.warn('[updates] The progress could not be shown');
    }
  };
  const isKnown = isCount(total) && total > 0;
  if (isKnown) reach(0);
  return {
    checked(bytes) {
      if (!isKnown || !isCount(bytes)) return;
      sure = Math.min(sure + bytes, total);
      reach(sure);
    },
    arrived(bytes) {
      if (isKnown && isCount(bytes)) reach(Math.min(bytes, total - 1));
    },
    finish() {
      if (isKnown) reach(total);
    },
  };
}
