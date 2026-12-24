import type { Store } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import type { CatalogModel } from '../model-catalog/types';
import type { LookupStep } from '../chat/types';
import { RecordReader } from './reader';
import { LookupSession, type Start } from './session';
import type { Asked } from './types';

/**
 * The providers whose models look things up in the chat. Each had a real run first. AI Studio had none yet, so it gets its
 * records with the question as before.
 */
export const TRIED: readonly string[] = ['openai', 'anthropic', 'google'];

/**
 * Whether a model may look things up itself. The list of models says who can use tools, by the provider's own name, or by
 * the whole name for AI Studio, which passes on many. A model that is not on it, and every one on this computer, gets its
 * records with the question as before.
 */
export const canLookUp = (models: readonly CatalogModel[], provider: string, model: string, tried = TRIED) =>
  tried.includes(provider) && models.some((item) => item.capabilities.includes('tool-use')
    && (provider === 'tuturuuu-ai' ? item.id === model : item.provider === provider && item.model === model));

export type LookupStart = (asked: Asked, start: Start, signal: AbortSignal, show: (step: LookupStep, count?: number) => void) => LookupSession;
/** Undefined for a model that does not look things up. */
export type Lookups = (provider: string, model: string) => LookupStart | undefined;

export const chatLookups = (store: Store, catalog: { get(): { models: CatalogModel[] } }, embeddings?: Pick<EmbeddingService, 'rankQuestion'>, now?: () => number, tried?: readonly string[]): Lookups =>
  (provider, model) => canLookUp(catalog.get().models, provider, model, tried)
    ? (asked, start, signal, show) => new LookupSession(store, new RecordReader(store, embeddings, now), asked, start, signal, show) : undefined;
