import type { Store } from '../db/store';
import type { Settle } from '../generate/counted';

/** What background requests may cost in a day unless the person chose otherwise, in US dollars. */
export const DAILY_USD = 1;
export const DAILY_USD_MAX = 1_000;
export const DAILY_LIMIT = 'mind.aiDailyUsd';
const SPENT = 'mind.spent';

interface Day { day: string; usd: number; unpriced: number }
export const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
/** In whole billionths, so that what is counted and taken back leaves nothing behind. */
const whole = (usd: number) => Math.max(0, Math.round(usd * 1e9) / 1e9);

/** Null when the person chose no limit. A damaged value counts as the usual limit, never as none. */
export function dailyLimit(saved: string | null): number | null {
  if (saved === 'none') return null;
  const value = Number(saved ?? DAILY_USD);
  return Number.isFinite(value) && value > 0 && value <= DAILY_USD_MAX ? value : DAILY_USD;
}

/**
 * What today's background requests cost, and the limit for it. The monthly limit in Usage counts the same costs, but of
 * every request, the person's own too, and it only warns. This one stops the background for the day. One line for the current day, so nothing piles up.
 * A request of unknown cost is only counted: an amount cannot limit it, and the page says so.
 */
export class Spending {
  /** What goes on now, counted with the most it can cost. */
  private readonly open = new Set<{ day: string; most: number | null }>();

  constructor(private readonly store: Store, private readonly today: () => string) {}

  limit() { return dailyLimit(this.store.getSetting(DAILY_LIMIT)); }

  setLimit(value: number | null) { this.store.setSetting(DAILY_LIMIT, value === null ? 'none' : String(value)); }

  /** What today came to, as far as it is known: a request that goes on is not in it yet. */
  spent(): Omit<Day, 'day'> {
    const { usd, unpriced } = this.counted();
    const open = [...this.open].filter(({ day }) => day === this.today());
    return { usd: whole(usd - open.reduce((sum, { most }) => sum + amount(most), 0)), unpriced: Math.max(0, unpriced - open.filter(({ most }) => most === null).length) };
  }

  private counted(): Omit<Day, 'day'> {
    const day = this.today();
    try {
      const saved = JSON.parse(this.store.getSetting(SPENT) ?? 'null') as Partial<Day> | null;
      if (saved?.day === day) return { usd: amount(saved.usd), unpriced: amount(saved.unpriced) };
    } catch { /* Damaged: the number of requests still limits the day. */ }
    return { usd: 0, unpriced: 0 };
  }

  /** The cost as Usage has it, or what the monthly limit counts for it. Null when nothing can be said. */
  add(cost: number | null) { this.count(amount(cost), Number(cost === null)); }

  /**
   * Counts what a request can cost at most before it leaves, and what it did cost once that is known. One that was cut
   * off, or never ended because Lumen was closed, stays counted with all of it: the service may charge for it.
   */
  hold(most: number | null): Settle {
    const request = { day: this.today(), most };
    this.add(most);
    this.open.add(request);
    return (cost) => {
      // Over midnight it belongs to the day it was sent on, whose sum is gone.
      if (!this.open.delete(request) || cost === null || this.today() !== request.day) return;
      this.count(amount(cost) - amount(most), -Number(most === null));
    };
  }

  private count(cost: number, unpriced: number) {
    const now = this.counted();
    this.store.setSetting(SPENT, JSON.stringify({ day: this.today(), usd: whole(now.usd + cost), unpriced: Math.max(0, now.unpriced + unpriced) } satisfies Day));
  }

  /** No further request to a cloud model today. The one that reached the limit may have gone a little over it. */
  reached() { return this.over(this.spent()); }
  /** The same right before sending: another request that goes on may still cost as much as it can. */
  full() { return this.over(this.counted()); }

  /** Whether something that can wait or be left out may still cost this. What has no known price cannot be counted, so a limit keeps it out. */
  allows(most: number | null) { return this.limit() === null || (most !== null && !this.full()); }

  private over({ usd }: Omit<Day, 'day'>) {
    const limit = this.limit();
    return limit !== null && usd >= limit;
  }
}
