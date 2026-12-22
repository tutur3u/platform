import type { Field, RecordData } from '../domain/fields';
import crm from './scenarios/crm.json';
import hiring from './scenarios/hiring.json';
import knowledge from './scenarios/knowledge.json';
import projects from './scenarios/projects.json';
import reading from './scenarios/reading.json';
import research from './scenarios/research.json';

export const TOUR_STEPS = ['generate', 'chat', 'relations', 'graph', 'import', 'embeddings', 'insights'] as const;
export type TourStep = (typeof TOUR_STEPS)[number];

interface Localized { en: string; vi: string }
interface ScenarioDataset {
  id: string;
  name: Localized;
  fields: (Omit<Field, 'label' | 'type'> & { type: string; label: Localized })[];
  records: { en: readonly RecordData[]; vi: readonly RecordData[] };
}

export interface Scenario {
  id: string;
  lens: string;
  tour: string[];
  title: Localized;
  description: Localized;
  generate: Localized;
  ask: Localized;
  collections: ScenarioDataset[];
}

export const SCENARIOS: Scenario[] = [crm, projects, research, reading, hiring, knowledge];
