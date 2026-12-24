import type { Database } from 'bun:sqlite';
import { LumenError } from '../errors';
import type { Hold } from '../generate/counted';
import { amount, DAILY_USD_MAX } from '../mind/spending';

/** What the background of all projects together may cost in a day unless the person chose otherwise, in US dollars. */
export const EVERYWHERE_USD = 3;
/** The same as a number of requests, for models whose price is not known: an amount cannot limit those. */
export const EVERYWHERE_REQUESTS = 30;
export const REQUESTS_MAX = 1_000;
const LIMIT = 'setting.ai.everywhere.dailyUsd';
const REQUESTS = 'setting.ai.everywhere.dailyUnpriced';
const SPENT = 'setting.ai.everywhere.spent';

interface Day { day: string; usd: number; unpriced: number }
/** The day before is kept as well, for a clock that is set back. */
type Saved = Partial<Day> & { last?: Partial<Day> };

/**
 * The limit for every project of this data folder, kept with the first one. What a request can cost at most is counted
 * before it goes out, in one step with the check, so requests of several projects at the same time cannot pass the limit
 * together. A request that never ended, as when Lumen was closed, stays counted that day.
 */
export class SharedSpending {
  constructor(private readonly db: Database, private readonly today: () => string) {}

  /** Null for no limit, which only the person chooses. */
  limit(): number | null {
    const saved = this.read(LIMIT);
    if (saved === 'none') return null;
    const value = Number(saved ?? Number.NaN);
    return Number.isFinite(value) && value > 0 && value <= DAILY_USD_MAX ? value : EVERYWHERE_USD;
  }

  /** The limits chosen in projects before there was one for all. The lowest holds for all, and none of them raises it. */
  begin(limits: number[]) {
    const lowest = Math.min(EVERYWHERE_USD, ...limits);
    if (this.read(LIMIT) === null && lowest < EVERYWHERE_USD) this.setLimit(lowest);
  }

  setLimit(value: number | null) { this.write(LIMIT, value === null ? 'none' : String(value)); }

  /** How many requests of unknown cost may go out in a day while there is a limit. */
  requests(): number {
    const value = Number(this.read(REQUESTS) ?? Number.NaN);
    return Number.isInteger(value) && value > 0 && value <= REQUESTS_MAX ? value : EVERYWHERE_REQUESTS;
  }

  setRequests(value: number) { this.write(REQUESTS, String(value)); }

  spent(): Omit<Day, 'day'> {
    const day = this.today();
    try {
      const saved = JSON.parse(this.read(SPENT) ?? 'null') as Saved | null;
      const now = [saved, saved?.last].find((item) => item?.day === day);
      if (now) return { usd: amount(now.usd), unpriced: amount(now.unpriced) };
    } catch { /* Damaged: each project still has its own limit and number of requests. */ }
    return { usd: 0, unpriced: 0 };
  }

  /** Whether a request that can cost this much may go out now. Null for one without a known price. */
  allows(most: number | null) {
    const limit = this.limit();
    const { usd, unpriced } = this.spent();
    return limit === null || (usd < limit && (most === null ? unpriced < this.requests() : usd + most <= limit));
  }

  /** Counts a request before it is sent, or throws when it could pass the limit. */
  readonly hold: Hold = (most) => {
    const day = this.today();
    this.db.transaction(() => {
      if (!this.allows(most)) throw new LumenError('generation_busy', 409);
      this.add(most ?? 0, Number(most === null));
    }).immediate();
    let open = true;
    return (cost) => {
      if (!open) return;
      open = false;
      if (cost === null) return;
      this.db.transaction(() => {
        // Over midnight it belongs to the day it was sent on, whose sum is gone.
        if (this.today() !== day) return;
        this.add(cost - (most ?? 0), -Number(most === null));
      }).immediate();
    };
  };

  private add(cost: number, unpriced: number) {
    const now = this.spent();
    const last = this.other();
    // Whole billionths, so that what is held and given back leaves nothing behind.
    this.write(SPENT, JSON.stringify({ day: this.today(), usd: Math.max(0, Math.round((now.usd + cost) * 1e9) / 1e9), unpriced: Math.max(0, now.unpriced + unpriced), ...(last && { last }) } satisfies Day & Saved));
  }

  /** The other day that is kept, if any. */
  private other(): Partial<Day> | undefined {
    try {
      const saved = JSON.parse(this.read(SPENT) ?? 'null') as Saved | null;
      if (!saved?.day) return;
      return saved.day === this.today() ? saved.last : { day: saved.day, usd: amount(saved.usd), unpriced: amount(saved.unpriced) };
    } catch { return undefined; }
  }

  private read(key: string) { return (this.db.query('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | null)?.value ?? null; }
  private write(key: string, value: string) { this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value); }
}
