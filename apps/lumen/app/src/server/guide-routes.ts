import type { LensStore } from '../data/lenses';
import type { Store } from '../db/store';
import type { BuiltinEmbeddings } from '../embeddings/builtin';
import { LumenError } from '../errors';
import { createScenario } from '../guide/scenarios';
import { SCENARIOS } from '../guide/scenario-catalog';
import type { Route } from './router';

export function guideRoutes(store: Store, lenses: LensStore, builtin: BuiltinEmbeddings): Route[] {
  const setup = () => ({
    firstRun: store.getSetting('onboarding.eligible') === 'true' && !store.getSetting('onboarding.dismissed'),
    scenario: store.getSetting('onboarding.scenario'),
    collection: store.getSetting('onboarding.collection'),
    data: Boolean(store.db.query('SELECT 1 FROM raw_inputs LIMIT 1').get()) || store.listCollections().some((row) => row.count > 0),
    chat: Boolean(store.db.query('SELECT 1 FROM chat_turns LIMIT 1').get()),
    model: builtin.downloaded || store.getSetting('default.generate.provider') != null,
  });
  return [
    { method: 'GET', path: '/api/guide/setup', handle: setup },
    {
      method: 'POST', path: '/api/guide/setup', optionalBody: true,
      handle: () => { store.setSetting('onboarding.dismissed', 'true'); return setup(); },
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
