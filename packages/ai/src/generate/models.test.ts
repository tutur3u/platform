import { expect, it } from 'vitest';
import retired from '../credits/retired-models.json';
import {
  isRunningModel,
  REQUEST_MODEL_NAMES,
  resolveRequestedModel,
} from './models';

const stateOf = new Map(retired.models.map(({ name, state }) => [name, state]));
// A model that is not in the list runs.
const stateFor = (name: string) => stateOf.get(name) ?? 'running';

it.each(REQUEST_MODEL_NAMES)('%s is answered by a model that runs', (name) => {
  const requested = resolveRequestedModel(name, [name]);
  if ('allowed' in requested) throw new Error('refused');
  expect(isRunningModel(requested.runs)).toBe(true);
  expect(stateFor(requested.runs)).not.toMatch(/off|rerouted/u);
  // A name only changes hands because its own model is gone.
  if (requested.runs !== name) {
    expect(stateFor(name)).toMatch(/off|rerouted/u);
  }
});
