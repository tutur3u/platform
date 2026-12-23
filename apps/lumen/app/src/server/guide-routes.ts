import type { LensStore } from '../data/lenses';
import type { Store } from '../db/store';
import type { BuiltinEmbeddings } from '../embeddings/builtin';
import { LumenError } from '../errors';
import { createScenario } from '../guide/scenarios';
import { hasData, START_SKIPPED } from '../guide/start';
import { SCENARIOS } from '../guide/scenario-catalog';
import type { Route } from './router';

export function guideRoutes(store: Store, lenses: LensStore, builtin: BuiltinEmbeddings): Route[] {
  const setup = () => ({
    scenario: store.getSetting('onboarding.scenario'),
    collection: store.getSetting('onboarding.collection'),
    // An example is not yet the person's own data.
    data: hasData(store, false),
    chat: Boolean(store.db.query('SELECT 1 FROM chat_turns LIMIT 1').get()),
    model: builtin.downloaded || ['generate', 'ask'].some((job) => store.getSetting(`default.${job}.provider`) != null),
  });
  return [
    { method: 'GET', path: '/api/guide/setup', handle: setup },
    {
      method: 'POST', path: '/api/guide/setup', optionalBody: true,
      handle: () => { store.setSetting(START_SKIPPED, 'true'); return setup(); },
    },
    {
      method: 'POST', path: '/api/guide/scenario',
      handle: ({ body }) => {
        if (typeof body.id !== 'string') throw new LumenError('scenario_missing', 404);
        return createScenario(store, lenses, body.id, body.locale === 'vi' ? 'vi' : 'en');
      },
    },
    {
      method: 'GET', path: '/api/guide/scenario/:id',
      handle: ({ params }) => {
        const id = store.getSetting(`scenario.${params.id!}`);
        const scenario = SCENARIOS.find((item) => item.id === id);
        return scenario ? { generate: scenario.generate, ask: scenario.ask } : null;
      },
    },
  ];
}
