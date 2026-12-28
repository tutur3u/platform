import type { FinderModel } from '../review/types';
import type { MindSettings, SeenTerms } from './types';

type Models = Record<'links' | 'other', FinderModel | null>;

/** The models that read in the background, each once: the one for everything else, then the one for connections. */
export const readersOf = ({ links, other }: Models) => [other, links].flatMap((model, at) => model && !(at && model.provider === other?.provider && model.model === other.model) ? [model] : []);

/** What a person has to know before a model reads in the background, as a page shows it now. */
export const termsOf = (models: Models, { aiChats, aiDaily, aiDailyUsd }: MindSettings): SeenTerms =>
  ({ readers: readersOf(models).map(({ provider, model, place, address }) => ({ provider, model, place, ...(address && { address }) })), aiChats, aiDaily, aiDailyUsd });

const said = ({ readers, aiChats, aiDaily, aiDailyUsd }: SeenTerms) => JSON.stringify([readers.map(({ provider, model, place, address }) => [provider, model, place, address]), aiChats, aiDaily, aiDailyUsd]);
export const sameTerms = (a: SeenTerms, b: SeenTerms) => said(a) === said(b);
