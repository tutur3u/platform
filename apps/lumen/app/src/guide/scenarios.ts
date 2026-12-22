import { randomUUID } from 'node:crypto';
import type { LensStore } from '../data/lenses';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { SCENARIOS } from './scenario-catalog';

export function createScenario(store: Store, lenses: LensStore, id: string, language: 'en' | 'vi') {
  const scenario = SCENARIOS.find((item) => item.id === id);
  if (!scenario) throw new LumenError('scenario_missing', 404);
  return store.db.transaction(() => {
    const collections = new Map(scenario.collections.map((item) => [item.id, randomUUID()]));
    const records = new Map<string, string>();
    for (const entry of scenario.collections) {
      const collectionId = collections.get(entry.id)!;
      store.createCollection({
        id: collectionId, name: entry.name[language],
        fields: entry.fields.map((field) => ({
          ...field, label: field.label[language], ...(field.target ? { target: collections.get(field.target) } : {}),
        })),
      });
      lenses.assign(collectionId, scenario.lens);
      const data = entry.records[language].map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => {
        if (typeof value === 'string' && /^@[\w]+\/\d+$/.test(value)) {
          const target = records.get(value.slice(1));
          if (!target) throw new LumenError('scenario_missing', 500);
          return [key, target];
        }
        return [key, value];
      })));
      const created = store.createRecords(collectionId, data, 'import');
      for (const [i, record] of created.entries()) records.set(`${entry.id}/${i}`, record.id);
      store.setSetting(`scenario.${collectionId}`, scenario.id);
    }
    const collectionId = collections.get(scenario.collections.at(-1)!.id)!;
    store.setSetting('onboarding.scenario', id);
    store.setSetting('onboarding.collection', collectionId);
    return { collectionId, collections: [...collections.values()] };
  })();
}
