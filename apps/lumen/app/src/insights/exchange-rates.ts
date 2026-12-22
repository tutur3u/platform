import type { Store } from '../db/store';
import { pinnedFetch, type Fetch } from '../net/pinned-fetch';
import { BUDGET_CURRENCIES, type Budget, type BudgetCurrency } from './budget';

const KEY = 'budget.rates.usd';
const DAY = 86_400_000;
const MAX_BYTES = 64 * 1024;
type Rates = Partial<Record<BudgetCurrency, number>>;
type Snapshot = { asOf: number; rates: Rates };

function snapshot(asOf: unknown, rates: unknown, now: number): Snapshot | undefined {
  if (typeof asOf !== 'number' || !Number.isSafeInteger(asOf) || asOf <= 0 || asOf > now || now - asOf >= 7 * DAY
    || !rates || typeof rates !== 'object' || Array.isArray(rates)) return;
  const clean: Rates = {};
  for (const code of BUDGET_CURRENCIES) {
    const rate = (rates as Record<string, unknown>)[code];
    if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= 1_000_000) clean[code] = rate;
  }
  if (clean.USD !== 1) return;
  return { asOf, rates: clean };
}

function cached(raw: string | null, now: number) {
  if (!raw || raw.length > MAX_BYTES) return;
  try {
    const value = JSON.parse(raw);
    return snapshot(value.asOf, value.rates, now);
  } catch {
    return;
  }
}

// https://www.exchangerate-api.com/docs/free — daily USD table, independent of the project and amount.
async function download(fetcher?: Fetch) {
  const request = pinnedFetch((host) => host === 'open.er-api.com', fetcher);
  const response = await request('https://open.er-api.com/v6/latest/USD', {
    method: 'GET', credentials: 'omit', signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok || !response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) return;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = JSON.parse(text + decoder.decode());
  if (data.result !== 'success' || data.base_code !== 'USD' || !Number.isSafeInteger(data.time_last_update_unix)) return;
  return snapshot(data.time_last_update_unix * 1000, data.rates, Date.now());
}

/** One instance per project. A failed refresh never extends the source timestamp. */
export class ExchangeRates {
  private refreshing?: Promise<Snapshot | undefined>;
  private retryAt = 0;

  constructor(private readonly store: Pick<Store, 'getSetting' | 'setSetting'>, private readonly fetcher?: Fetch) {}

  async quote(currency: BudgetCurrency): Promise<Budget['quote']> {
    if (currency === 'USD') return null;
    const now = Date.now();
    let table = cached(this.store.getSetting(KEY), now);
    if (!table?.rates[currency] || now - table.asOf >= DAY) {
      if (!this.refreshing && now >= this.retryAt) {
        this.retryAt = now + 60 * 60_000;
        this.refreshing = download(this.fetcher).then((next) => {
          if (!next?.rates[currency] || (table && next.asOf < table.asOf)) return;
          this.store.setSetting(KEY, JSON.stringify(next));
          return next;
        }).catch(() => undefined).finally(() => { this.refreshing = undefined; });
      }
      if (this.refreshing) table = await this.refreshing ?? table;
    }
    const perUsd = table?.rates[currency];
    if (!table || !perUsd || Date.now() - table.asOf >= 7 * DAY) return null;
    return { perUsd, asOf: table.asOf, stale: Date.now() - table.asOf >= DAY };
  }
}
