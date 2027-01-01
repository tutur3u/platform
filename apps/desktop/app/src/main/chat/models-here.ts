import type { Call, Get } from './call.ts';
import { withPlaces } from './places.ts';
import { type Model, modelsHere } from './values.ts';
import { shaped } from './engine.ts';

const MOST = 4 * 1_024 * 1_024;

/**
 * Asks Ollama and LM Studio at their saved addresses which models they have, so
 * it needs no click. Nothing of the person goes along. Only what runs on this
 * Mac is shown, though a saved address can be that of another computer.
 */
export async function readModelsHere(
  call: Call,
  get: Get,
  worksAlone: () => Promise<boolean>
): Promise<Model[]> {
  const lists = await Promise.all(
    ['ollama', 'lmstudio'].map(async (server) => {
      try {
        const answer = await get(call, `/api/local-providers/${server}`, MOST);
        return shaped(() => modelsHere(answer, server));
      } catch {
        call.still();
        return [];
      }
    })
  );
  const list = { models: lists.flat(), more: [], usual: null };
  return (await withPlaces(list, worksAlone)).models;
}
