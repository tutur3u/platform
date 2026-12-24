import type { Store } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import type { CatalogModel } from '../model-catalog/types';
import type { ChatScope, LookupStep } from '../chat/types';
import { TOOL_RULES } from '../generate/ask-rules';
import { RecordReader } from './reader';
import { LookupSession, type Start } from './session';
import type { Asked } from './types';
import type { WebAccess } from '../web/service';
import { type Looking, WebSession, type WebStart } from '../web/session';
import { OFFER_RULE } from '../web/offer';
import { WEB_RULES } from '../web/tools';
import { ON_THE_WEB } from '../web/types';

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

export interface LookupStart {
  (asked: Asked, start: Start & { web?: WebStart }, signal: AbortSignal, show: (step: LookupStep, count?: number) => void): Looking;
  /** What the model is told about them, for the rules at the start of the question. */
  rules: string;
  web: boolean;
  /** The web is only turned off: this model could use it in this chat. Then the person can be offered to turn it on. */
  offers: boolean;
}
/** Undefined for a model that does not look things up. */
export type Lookups = (provider: string, model: string, scope: ChatScope) => LookupStart | undefined;

export const chatLookups = (store: Store, catalog: { get(): { models: CatalogModel[] } }, embeddings?: Pick<EmbeddingService, 'rankQuestion'>, now?: () => number, tried?: readonly string[], access?: WebAccess): Lookups =>
  (provider, model, scope) => {
    if (!canLookUp(catalog.get().models, provider, model, tried)) return undefined;
    const could = ON_THE_WEB.includes(provider) && access?.fits(scope);
    const web = could && access?.on ? access : undefined;
    const begin = (asked: Asked, start: Start & { web?: WebStart }, signal: AbortSignal, show: (step: LookupStep, count?: number) => void): Looking => {
      const records = new LookupSession(store, new RecordReader(store, embeddings, now), asked, start, signal, show);
      return web && start.web && asked.chat ? new WebSession(records, web, asked.chat.id, start.web, signal, show, now) : records;
    };
    return Object.assign(begin, { rules: web ? `${TOOL_RULES}\n${WEB_RULES}` : could ? `${TOOL_RULES}\n${OFFER_RULE}` : TOOL_RULES, web: Boolean(web), offers: Boolean(could && !web) });
  };
