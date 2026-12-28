import type { AnswerSpeed } from './types';

/** Times one answer. `now` is replaceable in tests. */
export function timeAnswer(now: () => number = () => performance.now()) {
  const began = now();
  const since = () => Math.max(0, Math.round(now() - began));
  let startMs: number | undefined;
  let wordMs: number | undefined;
  return {
    start() { startMs ??= since(); },
    word(text: string) {
      if (!text.trim() || wordMs !== undefined) return;
      wordMs = since();
      startMs ??= wordMs;
    },
    /** Those words only led to a lookup. */
    again() { wordMs = undefined; },
    done(tokens: Omit<AnswerSpeed, 'startMs' | 'wordMs' | 'totalMs'>): AnswerSpeed {
      return { startMs, wordMs, totalMs: since(), ...tokens };
    },
  };
}

/**
 * Tokens per second while the model was writing. A reply that came in one piece, or too fast to time,
 * is measured over the whole call instead, which includes reading the question: `whole` says so.
 */
export function tokensPerSecond(speed: AnswerSpeed): { rate: number; whole: boolean } | null {
  if (!speed.outputTokens) return null;
  const writing = speed.startMs === undefined ? 0 : speed.totalMs - speed.startMs;
  const whole = writing < 200;
  const ms = whole ? speed.totalMs : writing;
  return ms > 0 ? { rate: speed.outputTokens / (ms / 1000), whole } : null;
}
