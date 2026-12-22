import { redactStoredText } from '../secrets/redact';
import type { ActivityStep, ChatActivity, ThinkingMode } from './types';

/** Keep the execution record structured. Provider messages, prompts and tool arguments never enter it. */
export function trackActivity(mode: ThinkingMode, publish: (step: ActivityStep) => void, now = Date.now) {
  const activity: ChatActivity = { mode, steps: [] };
  const started = now();
  function mark(kind: ActivityStep['kind'], count?: number) {
    const step = { kind, elapsedMs: Math.max(0, now() - started), count };
    activity.steps.push(step);
    publish(step);
  }
  function summary(value: string, reasoningTokens?: number) {
    const text = redactStoredText(value).trim().slice(0, 1800);
    if (text) activity.summary = text;
    if (typeof reasoningTokens === 'number' && Number.isSafeInteger(reasoningTokens) && reasoningTokens > 0) {
      activity.reasoningTokens = reasoningTokens;
    }
  }
  return { activity, mark, summary };
}
