import { z } from 'zod';
import { endCloudChoice } from '../embeddings/cloud-choice';
import type { EmbeddingService } from '../embeddings/service';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { MainProject } from '../shared/main-project';
import type { ProjectKeys } from '../shared/keys';
import { SHARED_GROUPS, type SharedGroup } from '../shared/settings';
import type { Route } from './router';

/** Which of a project's AI settings are its own. `older` names the providers whose own key is still saved here but not used, `lost` those whose own key cannot be read. `programs`: whether programs connected through MCP may use the project. */
export interface AiScope { groups: Record<SharedGroup, boolean>; keys: Record<string, boolean>; older: string[]; lost: Record<string, 'file' | 'record'>; here: boolean; programs: boolean; settled: boolean }
export interface MainChoice { choices: { id: string; name: string; workspace: string }[]; made?: string }

const change = z.union([
  z.strictObject({ group: z.enum(SHARED_GROUPS as [SharedGroup, ...SharedGroup[]]), own: z.boolean() }),
  z.strictObject({ key: z.string().max(60), own: z.boolean() }),
  z.strictObject({ here: z.boolean() }),
  z.strictObject({ programs: z.boolean() }),
]);

/** Whether a project uses the default or its own choice, and whether everything in it stays on this computer. */
export function scopeRoutes(store: Store, keys: ProjectKeys, embeddings: EmbeddingService): Route[] {
  const shared = store.shared!;
  const scope = (): AiScope => ({
    groups: Object.fromEntries(SHARED_GROUPS.map((group) => [group, shared.isOwn(group)])) as AiScope['groups'],
    // The first project's keys are the ones for all.
    keys: Object.fromEntries(keys.definitions.map(({ name }) => [name, keys.own !== keys.shared && keys.isOwn(name)])),
    older: keys.definitions.map(({ name }) => name).filter((name) => keys.hasOlder(name)),
    lost: Object.fromEntries(keys.definitions.flatMap(({ name }) => { const why = keys.lost(name); return why ? [[name, why]] : []; })),
    here: shared.staysHere, programs: shared.programsMay, settled: shared.settled(),
  });
  return [
    { method: 'GET', path: '/api/ai-scope', handle: scope },
    {
      method: 'PUT', path: '/api/ai-scope', bodyLimit: 512,
      handle: ({ body }) => {
        const input = change.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        const { data } = input;
        if ('here' in data) {
          // An agreement to send records away ends with it, so it does not come back when this is turned off.
          if (data.here) embeddings.keysLeaving(keys.definitions.map(({ name }) => name));
          shared.stayHere(data.here);
        } else if ('programs' in data) shared.letPrograms(data.programs);
        else if ('key' in data) {
          if (keys.own === keys.shared || !keys.definitions.some(({ name }) => name === data.key)) throw new LumenError('unknown_provider', 404);
          if (keys.isOwn(data.key) !== data.own) embeddings.keysLeaving([data.key]);
          keys.setOwn(data.key, data.own);
        } else if (data.own) shared.keepOwn(data.group);
        else {
          if (data.group === 'index' && shared.isOwn('index')) endCloudChoice(store);
          shared.useDefault(data.group);
        }
        return scope();
      },
    },
  ];
}

/** `ai-off` lists the projects where background AI is off. `ai-main` is asked once, when nobody can tell whose choices are meant for every project. `made` names the first project while nobody read yet that its choices became the default. */
export const mainRoutes = (main: MainProject, choose: (id: unknown) => Promise<void>): Route[] => [
  { method: 'GET', path: '/api/ai-main', handle: (): MainChoice => ({ choices: main.decide(), made: main.made() }) },
  { method: 'POST', path: '/api/ai-main/seen', bodyLimit: 128, optionalBody: true, handle: () => { main.seen(); return { ok: true }; } },
  { method: 'POST', path: '/api/ai-main', bodyLimit: 128, handle: async ({ body }) => {
    if (body.undo === true) await main.undo();
    else await choose(body.project ?? null);
    return { ok: true };
  } },
  { method: 'GET', path: '/api/ai-off', handle: (): MainChoice => ({ choices: main.off() }) },
];
