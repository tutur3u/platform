import { ASK_CHARS } from '../generate/types';
import { CHOSEN_CHARS, contextRoom } from './context-room';
import { DEFAULT_CONTEXT, type ModelSettings } from './model-options';
import { testedModel } from './tested-model';

/** What Lumen's own test ran this model with, also for another build of it. Undefined for a model that was not tested. */
export function testedRun(model: string) {
  const found = testedModel(model);
  return found && { context: found.context, reasoning: found.reasoning };
}

/** The context length Lumen loads a model with, whatever the engine would use by itself. */
export const contextFor = (model: string, settings: Pick<ModelSettings, 'contextLength'>) =>
  settings.contextLength ?? testedRun(model)?.context ?? DEFAULT_CONTEXT;

/**
 * How much may go with a question. A model that is loaded with more than it was tested with, by another app or by the
 * engine's own default, still gets no more than in the test. Only a longer context that a person chose is used in full.
 */
export function runRoom(model: string, settings: Pick<ModelSettings, 'contextLength' | 'maxTokens'>, loaded: number) {
  const tested = testedRun(model)?.context;
  const own = settings.contextLength !== undefined && settings.contextLength !== tested;
  const most = own ? settings.contextLength! : tested ?? loaded;
  return contextRoom(Math.min(loaded, most), own ? CHOSEN_CHARS : ASK_CHARS, settings.maxTokens);
}
