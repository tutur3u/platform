import { expect, test } from 'bun:test';
import type { AuditStore } from '../src/audit/store';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { budgetAmount, type Budget } from '../src/insights/budget';
import { ExchangeRates } from '../src/insights/exchange-rates';
import type { RetentionService } from '../src/insights/retention';
import { InsightsService } from '../src/insights/service';
import type { Insights } from '../src/insights/types';
import { Logger } from '../src/logs/logger';
import { ModelCatalog } from '../src/model-catalog/service';
import type { Fetch } from '../src/net/pinned-fetch';
import { insightsRoutes } from '../src/server/insights-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

const DAY = 86_400_000;
const rates = { USD: 1, VND: 25_000, EUR: 0.9 };
const response = (overrides: Record<string, unknown> = {}) => Response.json({
  result: 'success', base_code: 'USD', time_last_update_unix: Math.floor(Date.now() / 1000), rates, ...overrides,
});

function project(fetcher: Fetch) {
  const temp = temporaryHome();
  const store = new Store(openDatabase(':memory:'));
  const logger = new Logger(':memory:');
  const usage = new UsageStore(store.db, new ModelCatalog(temp.home));
  const service = new InsightsService(store, usage, logger, fetcher);
  const routes = insightsRoutes(service, {} as AuditStore, {} as RetentionService);
  const budget = (body?: unknown) => dispatch(routes, new Request('http://lumen.test/api/insights/budget', {
    method: body === undefined ? 'GET' : 'PUT',
    headers: { 'content-type': 'application/json', 'x-lumen-project': 'fixture-project' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })) as Promise<Budget>;
  return {
    store, budget,
    overview: () => dispatch(routes, new Request('http://lumen.test/api/insights')) as Promise<Insights>,
    close() { store.db.close(); logger.close(); temp.cleanup(); },
  };
}

test('legacy USD, invalid settings and clearing a budget require no outbound requests', async () => {
  let calls = 0;
  const app = project(async () => { calls++; return response(); });
  try {
    expect(await app.budget()).toMatchObject({ monthly: null, currency: 'USD', quote: null });
    app.store.setSetting('budget.monthly', '42.75');
    expect((await app.overview()).budget).toMatchObject({ monthly: 42.75, currency: 'USD' });
    expect(await app.budget({ monthly: 12.34 })).toMatchObject({ monthly: 12.34, currency: 'USD' });
    for (const body of [
      {}, { monthly: 0 }, { monthly: -1 }, { monthly: 1_000_001 }, { monthly: '5' },
      { monthly: 1, currency: 'XXX' }, { monthly: 1, currency: null }, { monthly: 0.5, currency: 'VND' },
      { monthly: 100.1, currency: 'VND' }, { monthly: 1.001, currency: 'EUR' },
    ]) await expect(app.budget(body)).rejects.toMatchObject({ code: 'invalid_setting' });
    expect((await app.budget()).monthly).toBe(12.34);
    expect(await app.budget({ monthly: null, currency: 'VND' })).toMatchObject({ monthly: null, currency: 'USD' });
    expect(calls).toBe(0);
  } finally { app.close(); }
});

test('a VND limit compares unrounded USD usage and shares only a fixed GET across concurrent reads', async () => {
  const requests: Parameters<Fetch>[] = [];
  const app = project(async (...args) => { requests.push(args); return response(); });
  try {
    const insert = app.store.db.query("INSERT INTO ai_usage (ts, operation, provider, model, cost_nanos) VALUES (?, 'ask', 'fixture', 'demo', ?)");
    const now = new Date();
    insert.run(+now, 50_000_000_123);
    insert.run(+now, null);
    insert.run(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1), 99_000_000_000);
    const [budget] = await Promise.all([app.budget({ monthly: 1_250_000, currency: 'VND' }), app.budget()]);
    expect(budget).toMatchObject({
      spent: 50.000000123, unpriced: 1, monthly: 1_250_000, currency: 'VND', alert: true,
      quote: { perUsd: 25_000, stale: false },
    });
    expect(budgetAmount(budget.spent, budget)).toBeCloseTo(1_250_000.003075, 6);
    const overview = await app.overview();
    expect(overview.usage.total.costUsd).toBe(50.000000123);
    expect(overview.budget.spent).toBe(budget.spent);
    expect(overview.budget.projection).toBeGreaterThanOrEqual(budget.spent);
    expect(await app.budget({ monthly: 10_000, currency: 'EUR' })).toMatchObject({ quote: { perUsd: 0.9 }, alert: false });
    expect(await new ExchangeRates(app.store, async (...args) => { requests.push(args); return response(); }).quote('VND')).toEqual(budget.quote);
    expect(requests).toHaveLength(1);
    const [url, init] = requests[0]!;
    expect(url).toBe('https://open.er-api.com/v6/latest/USD');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toBeUndefined();
    expect(init?.body).toBeUndefined();
    expect(await app.budget({ monthly: null })).toMatchObject({ monthly: null, currency: 'USD', alert: false, quote: null });
  } finally { app.close(); }
});

test('each project keeps its own settings and cache and an offline first save retains the limit', async () => {
  const online = project(async () => response());
  let calls = 0;
  const offline = project(async () => { calls++; throw new Error('offline'); });
  try {
    await online.budget({ monthly: 500_000, currency: 'VND' });
    expect(await offline.budget()).toMatchObject({ currency: 'USD', monthly: null });
    offline.store.db.query("INSERT INTO ai_usage (ts, operation, provider, model, cost_nanos) VALUES (?, 'ask', 'fixture', 'demo', ?)").run(Date.now(), 5_000_000_000);
    await offline.budget({ monthly: 1, currency: 'VND' });
    const saved = await offline.budget();
    expect(saved).toMatchObject({ currency: 'VND', monthly: 1, spent: 5, quote: null, alert: false });
    expect(budgetAmount(saved.spent, saved)).toBeNull();
    expect(calls).toBe(1);
    expect((await online.budget()).monthly).toBe(500_000);
  } finally { online.close(); offline.close(); }
});

test('a bad refresh cannot extend the date or overwrite a usable cached quote', async () => {
  const asOf = Date.now() - 2 * DAY;
  const raw = JSON.stringify({ asOf, rates });
  const app = project(async () => response({ rates: { USD: 1, VND: -2 } }));
  try {
    app.store.setSetting('budget.rates.usd', raw);
    const saved = await app.budget({ monthly: 750_000, currency: 'VND' });
    expect(saved.quote).toEqual({ asOf, perUsd: 25_000, stale: true });
    expect(app.store.getSetting('budget.rates.usd')).toBe(raw);
    const fresh = new ExchangeRates(app.store, async () => response({ rates: { USD: 1, VND: 26_000 } }));
    expect(await fresh.quote('VND')).toMatchObject({ stale: false, perUsd: 26_000 });
  } finally { app.close(); }
});

test('malformed, future and expired data never supply a conversion', async () => {
  const now = Date.now();
  for (const raw of [
    '{', JSON.stringify({ asOf: now + DAY, rates }), JSON.stringify({ asOf: now - 8 * DAY, rates }),
    JSON.stringify({ asOf: now, rates: { USD: 1, VND: '25000' } }),
  ]) {
    const cache = { getSetting: () => raw, setSetting: () => {} };
    expect(await new ExchangeRates(cache, async () => new Response(null, { status: 429 })).quote('VND')).toBeNull();
  }
  for (const make of [
    () => response({ base_code: 'EUR' }), () => response({ result: 'error' }),
    () => response({ time_last_update_unix: Math.floor(now / 1000) + 3600 }),
    () => response({ time_last_update_unix: Math.floor((now - 8 * DAY) / 1000) }),
    () => response({ time_last_update_unix: 'yesterday' }), () => response({ rates: { USD: 2, VND: 25_000 } }),
    () => response({ rates: { USD: 1, VND: 0 } }), () => response({ padding: 'x'.repeat(65_536) }),
    () => new Response('{'),
  ]) {
    let writes = 0;
    const cache = { getSetting: () => null, setSetting: () => { writes++; } };
    expect(await new ExchangeRates(cache, async () => make()).quote('VND')).toBeNull();
    expect(writes).toBe(0);
  }
});
