import { liveText } from '../llm/live-text';
import { redactStoredText } from '../secrets/redact';
import type { ActivityNow, ActivityStep, ChatActivity, LookupStep, ThinkingKind, ThinkingMode } from './types';

/** The most thinking kept with an answer. A model on this computer can write far more than anyone reads. */
export const THINKING_LIMIT = 8_000;

/** Keep the execution record structured. Provider messages, prompts and tool arguments never enter it. */
export function trackActivity(mode: ThinkingMode, publish: (step: ActivityStep) => void,
  think?: (text: string, kind: ThinkingKind) => void, now = Date.now, tell: (now: ActivityNow) => void = () => {}) {
  const activity: ChatActivity = { mode, steps: [], bubbles: true };
  const started = now();
  function mark(kind: ActivityStep['kind'], count?: number, of?: number) {
    const step = { kind, elapsedMs: Math.max(0, now() - started), count, of };
    activity.steps.push(step);
    publish(step);
  }
  /** What was searched for goes to the page and not into the record. What left for the web stays there to be seen, unless it came from a record. */
  function lookup({ words, ...kept }: LookupStep, count?: number) {
    const step: ActivityStep = { kind: 'search', elapsedMs: Math.max(0, now() - started), count, lookup: words && kept.web && !kept.once ? { ...kept, words } : kept };
    // It wrote the answer only after the last of them.
    const writing = activity.steps.filter(({ kind }) => kind === 'answer').map((item) => ({ ...item, elapsedMs: step.elapsedMs }));
    activity.steps = [...activity.steps.filter(({ kind }) => kind !== 'answer'), step, ...writing];
    publish(words ? { ...step, lookup: { ...kept, words } } : step);
  }
  /** Where the records of an answer are. Said to the page only, as the record keeps the number of all. */
  function places(records: readonly { collectionId: string }[]) {
    const counts = new Map<string, number>();
    for (const { collectionId: id } of records) counts.set(id, (counts.get(id) ?? 0) + 1);
    if (counts.size) tell({ places: [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count) });
  }
  function summary(value: string, reasoningTokens?: number) {
    const text = redactStoredText(value).trim().slice(0, 1800);
    if (text) activity.summary = text;
    if (typeof reasoningTokens === 'number' && Number.isSafeInteger(reasoningTokens) && reasoningTokens > 0) {
      activity.reasoningTokens = reasoningTokens;
    }
  }
  let thought: { live: ReturnType<typeof liveText>; left: number; began: number } | undefined;
  let word: number | undefined;
  /** The next piece of the model's thinking. What is kept is exactly what was shown, with secrets hidden. */
  function thinking(part: string, kind: ThinkingKind) {
    if (!part) return;
    thought ??= { left: THINKING_LIMIT, began: now(), live: liveText('', (piece) => {
      const kept = activity.thinking?.text ?? '';
      // Spaces alone are not thinking.
      let text = kept ? piece : piece.trimStart();
      // Hiding a secret can make the text longer than what came in. Then it ends at the last whole word that fits.
      if (kept.length + text.length > THINKING_LIMIT) {
        text = text.slice(0, THINKING_LIMIT - kept.length).replace(/\S+$/, '');
        thought!.left = 0;
      }
      if (!text) return;
      activity.thinking = { text: kept + text, kind, ms: 0 };
      think?.(text, kind);
    }) };
    if (thought.left) thought.live.push(part.slice(0, thought.left));
    thought.left = Math.max(0, thought.left - part.length);
  }
  /** Visible words arrived, so the model stopped thinking about how to begin. */
  function answering() { word ??= now(); }
  /** Those words only led to a lookup, so it goes on thinking. */
  function again() { word = undefined; }
  /** The answer is complete. A word the limit cut in two is left out, because it could be part of a secret. */
  function answered() {
    if (!thought) return;
    if (thought.left) thought.live.end();
    if (activity.thinking) activity.thinking.ms = Math.max(0, (word ?? now()) - thought.began);
  }
  return { activity, mark, lookup, tell, places, summary, thinking, answering, again, answered };
}
