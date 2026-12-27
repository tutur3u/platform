import { api } from '../api';

/** How long one stop may take. Lumen is on this computer, so one that takes longer got lost. */
export const STOP_MS = 2_000;

/**
 * The answers of a chat that must end at Lumen, as leaving one does not end it. A stop can get lost on its way, and then
 * the answer would be written, paid and stored. So it is kept until Lumen has confirmed it, and sent again before the next question.
 */
export class AnswerStops {
  private readonly open = new Set<string>();
  constructor(private readonly chat: string, private readonly limit = STOP_MS) {}

  add(run: string) { this.open.add(run); }

  /** Never fails, and never takes longer than the limit. Undefined when there is nothing to stop. */
  send() {
    if (!this.open.size) return undefined;
    return Promise.all([...this.open].map((run) => api(`/api/chat/${this.chat}/stop`, { method: 'POST', body: { run }, keepalive: true, signal: AbortSignal.timeout(this.limit) })
      .then(() => { this.open.delete(run); }, () => {})));
  }
}
