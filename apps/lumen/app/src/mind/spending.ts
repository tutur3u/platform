import type { Store } from '../db/store';

/** What background requests may cost in a day unless the person chose otherwise, in US dollars. */
export const DAILY_USD = 1;
export const DAILY_USD_MAX = 1_000;
const LIMIT = 'mind.aiDailyUsd';
const SPENT = 'mind.spent';

interface Day { day: string; usd: number; unpriced: number }
const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;

/**
 * What today's background requests cost, and the limit for it. The monthly limit in Usage counts the same costs, but of
 * every request, the person's own too, and it only warns. This one stops the background for the day. One line for the current day, so nothing piles up.
 * A request of unknown cost is only counted: an amount cannot limit it, and the page says so.
 */
export class Spending {
  constructor(private readonly store: Store, private readonly today: () => string) {}

  /** Null when the person chose no limit. A damaged value counts as the usual limit, never as none. */
  limit(): number | null {
    const saved = this.store.getSetting(LIMIT);
    if (saved === 'none') return null;
    const value = Number(saved ?? DAILY_USD);
    return Number.isFinite(value) && value > 0 && value <= DAILY_USD_MAX ? value : DAILY_USD;
  }

  setLimit(value: number | null) { this.store.setSetting(LIMIT, value === null ? 'none' : String(value)); }

  spent(): Omit<Day, 'day'> {
    const day = this.today();
    try {
      const saved = JSON.parse(this.store.getSetting(SPENT) ?? 'null') as Partial<Day> | null;
      if (saved?.day === day) return { usd: amount(saved.usd), unpriced: amount(saved.unpriced) };
    } catch { /* Damaged: the number of requests still limits the day. */ }
    return { usd: 0, unpriced: 0 };
  }

  /** The cost as Usage has it, or what the monthly limit counts for it. Null when nothing can be said. */
  add(cost: number | null) {
    const { usd, unpriced } = this.spent();
    this.store.setSetting(SPENT, JSON.stringify({ day: this.today(), usd: usd + amount(cost), unpriced: unpriced + Number(cost === null) } satisfies Day));
  }

  /** No further request to a cloud model today. The one that reached the limit may have gone a little over it. */
  reached() {
    const limit = this.limit();
    return limit !== null && this.spent().usd >= limit;
  }
}
