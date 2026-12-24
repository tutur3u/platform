import type { Place } from '../review/types';

/** What a model does for a source, in the order a person meets it. `media`: a program on this computer reads words in pictures or speech in sound. */
export const STEP_TASKS = ['media', 'links', 'index', 'brief', 'facts', 'questions'] as const;
export type StepTask = (typeof STEP_TASKS)[number];

/** One model at one step of one source. `counts` is null when only the model is known: older versions of Lumen did not count for each source. */
export interface StepDone {
  task: StepTask; provider: string; model: string; place: Place;
  counts: { requests: number; failed: number; mixed: number; ms: number; costUsd: number; unpriced: number } | null;
}
/** `since`: when counting began, for a source that is older than that. What came before is not known. Null when all of it was counted. */
export interface SourceSteps { recorded: boolean; since: number | null; steps: StepDone[] }
