import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { Hold } from '../generate/counted';
import type { GenerationService } from '../generate/service';
import type { Spending } from '../mind/spending';
import { placeOf } from '../models/saved';
import type { UsageStore } from '../usage/service';

/** The cost limit of the day keeps a request back. Nothing was sent. */
export class DailyCostReached extends LumenError { constructor() { super('daily_cost_reached', 409); } }

/** What the requests that look for changes in a chat may cost in a day. They come with a message and nobody asked for them, so they go by the limit for the background. */
export interface DailyCost {
  /** Throws when no request to this model may leave today. */
  check: (provider: string, model: string) => void;
  /** Counts a request with the most it can cost right before it leaves, or throws. Undefined for a model on this computer or in the local network. */
  hold: (provider: string, model: string) => Hold | undefined;
}

/** While there is a limit, a model without a known price is not asked at all: no amount could stop it. */
export function dailyCost(store: Store, generation: Pick<GenerationService, 'describe'>, usage: Pick<UsageStore, 'ordinary'>, spending: Spending): DailyCost {
  const counts = (provider: string, model: string) => {
    const known = generation.describe(provider);
    return known !== null && placeOf(store, provider, model || known.defaultModel, known.local) === 'cloud';
  };
  const stopped = (priced: boolean) => spending.limit() !== null && (!priced || spending.full());
  return {
    check: (provider, model) => {
      if (counts(provider, model) && stopped(usage.ordinary(provider, model, { inputTokens: 1, outputTokens: 1 }) !== null)) throw new DailyCostReached();
    },
    hold: (provider, model) => counts(provider, model) ? (most) => store.db.transaction(() => {
      if (stopped(most !== null)) throw new DailyCostReached();
      return spending.hold(most);
    })() : undefined,
  };
}
