import { LumenError } from '../errors';

/** How often a running answer looks whether it may go on. */
const LOOK_MS = 300;

/**
 * Ends an answer that is still being written, thinking included, once `ended` says that the person turned its model
 * off or removed its key. Another model or a new key leaves it alone: the question went out before. A question that
 * was not sent yet is not ended here; the check right before sending refuses it in its own words.
 */
export function watchAnswer(ended: () => boolean) {
  const stop = new AbortController();
  let sent = false;
  const timer = setInterval(() => {
    try {
      if (sent && ended()) stop.abort();
    } catch { /* Not known right now. The next look tells. */ }
  }, LOOK_MS);
  return {
    signal: stop.signal,
    /** The request goes out now. */
    sent: () => { sent = true; },
    async run(reply: Promise<string>) {
      try {
        const text = await reply;
        if (!stop.signal.aborted) return text;
      } catch (error) {
        if (!stop.signal.aborted) throw error;
      } finally {
        sent = false;
      }
      throw new LumenError('answer_turned_off', 409);
    },
    end: () => clearInterval(timer),
  };
}
