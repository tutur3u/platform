import { LumenError } from '../errors';
import type { Generator } from './types';

const MOST_MS = 3 * 60_000;

/**
 * Brings the model of an open chat into memory, so that the first answer doesn't wait for it. Only for a model that
 * is proven to run on this computer, and nothing of the person is sent. It gives way to work that runs, and a model that
 * can't be loaded says why once it is asked something.
 */
export async function warmUp(generator: Generator | undefined, model: string, busy: boolean, closed: AbortSignal) {
  if (!generator?.local || !generator.warm || busy || closed.aborted) return false;
  try {
    await generator.warm(model, AbortSignal.any([closed, AbortSignal.timeout(MOST_MS)]));
    return true;
  } catch (error) {
    if (error instanceof LumenError || closed.aborted || (error instanceof Error && error.name === 'TimeoutError')) return false;
    throw error;
  }
}
