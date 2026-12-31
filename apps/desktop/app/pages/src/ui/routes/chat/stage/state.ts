import {
  type Stage,
  stageName,
} from '../../../../../../src/shared/lumen-activity';
import type { Pending } from '../use-answer';

/** What the figure shows. Speaking, listening and petting come with their own events later. */
export type StageState = 'resting' | 'thinking' | 'tool';

/**
 * The search before an answer reports its start, and the next step ends it. A
 * lookup of the model reports only that it is over, and brings a tool or a
 * count with it.
 */
const isSearching = (stage: Stage | undefined) =>
  stage !== undefined &&
  stageName(stage) === 'search' &&
  (typeof stage === 'string' ||
    (stage.tool === undefined && stage.count === undefined));

/** Only from what the chat really reports. Without an event it rests. */
export function stateOf(
  pending: Pick<Pending, 'far' | 'failed'> | undefined
): StageState {
  if (!pending || pending.failed !== undefined) return 'resting';
  const { far } = pending;
  if (far?.text || far?.state === 'done' || far?.state === 'failed')
    return 'resting';
  return isSearching(far?.stages?.at(-1)) ? 'tool' : 'thinking';
}

/** Shorter ones are skipped, so that nothing flickers. */
export const SETTLE_MS = 500;
