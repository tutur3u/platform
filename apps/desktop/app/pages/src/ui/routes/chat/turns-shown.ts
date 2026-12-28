import type { Turn } from './types';
import type { Pending } from './use-answer';

/**
 * The messages above the question that was just asked. One that is asked anew
 * hides the old one and all below it, but only while its answer is on the way.
 * Lumen puts it there with a finished answer. If that failed or was stopped,
 * everything is still in the chat, so it is shown again.
 */
export function turnsShown(
  turns: Turn[],
  pending: Pick<Pending, 'replace' | 'failed'> | undefined
): Turn[] {
  if (!pending?.replace || pending.failed !== undefined) return turns;
  const from = turns.findIndex(({ id }) => id === pending.replace);
  return from < 0 ? turns : turns.slice(0, from);
}
