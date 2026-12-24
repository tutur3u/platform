import type { Database } from 'bun:sqlite';
import { cloudRate } from '../embeddings/cloud-models';
import type { TokenUsage } from '../generate/ai-logging';
import type { ModelCatalog } from '../model-catalog/service';
import type { CatalogModel, PriceTier } from '../model-catalog/types';
import { redactStoredText } from '../secrets/redact';
import { USAGE_DIMENSIONS, type UsageCharge, type UsageDimension, type UsageEvent, type UsageGroup, type UsageOperation, type UsageOverview } from './types';

const DOLLAR = 1_000_000_000;
/**
 * From 12 January 2027 on Google charges 1.25 times the input price for the start of a chat that Gemini 4 keeps, and no
 * reply says how much that was. A single request asks to keep nothing, so only a chat can cost more than its tokens show.
 */
const LOW = `(cost_nanos > 0 AND provider = 'google' AND operation = 'ask' AND thread_id IS NOT NULL AND ts >= ${Date.UTC(2027, 0, 12)}
  AND (model GLOB 'gemini-[4-9]*' OR model GLOB 'gemini-[1-9][0-9]*' OR model GLOB 'gemini-helium*'))`;
const FREE = new Set(['ollama', 'lmstudio', 'builtin', 'sample']);
const TOTALS = `count(*) AS requests, count(*) - count(cost_nanos) AS unpriced,
  sum(input_tokens) AS inputTokens, sum(output_tokens) AS outputTokens, sum(total_tokens) AS totalTokens,
  sum(cost_nanos) / ${DOLLAR}.0 AS costUsd, nullif(sum(${LOW}), 0) AS atLeast`;
const TIMED = 'CASE WHEN duration_ms > 0 AND output_tokens > 0 THEN';
const SPEED = `sum(${TIMED} output_tokens END) * 1000.0 / sum(${TIMED} duration_ms END) AS speed`;
const DAY = 86_400_000;

function decimalCost(tokens: number | null, price: string | undefined, tiers: PriceTier[] | undefined, input: number | null) {
  if (tokens === 0) return 0;
  if (tokens === null || price === undefined) return null;
  const tier = input === null ? undefined : tiers?.find((item) => item.min <= input && (item.max === undefined || input < item.max));
  return tokens * Number(tier?.cost ?? price);
}

type Rate = Pick<CatalogModel, 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'inputTiers' | 'outputTiers' | 'cacheReadTiers' | 'cacheWriteTiers'>;

/**
 * Each token is priced once: read from the provider's cache, written to it, or neither. Without a price for a part,
 * or with parts that are more than the whole, the cost is unknown rather than guessed.
 */
function estimate(rate: Rate | undefined, { inputTokens: all, outputTokens }: Pick<UsageCharge, 'inputTokens' | 'outputTokens'>, read = 0, written = 0) {
  if (!rate || (all !== null && read + written > all)) return null;
  // The size of the whole question decides which price step applies, cached or not.
  const parts = [
    decimalCost(all === null ? null : all - read - written, rate.input, rate.inputTiers, all),
    decimalCost(read, rate.cacheRead, rate.cacheReadTiers, all),
    decimalCost(written, rate.cacheWrite, rate.cacheWriteTiers, all),
    decimalCost(outputTokens, rate.output, rate.outputTiers, all),
  ];
  return parts.reduce((sum, part) => sum === null || part === null ? null : sum + part, 0);
}

/**
 * What several requests cost together. The size of each decides its own price step. When a count of one is missing, or they
 * do not add up to the whole, the whole is priced as one.
 */
function together(rate: Rate | undefined, whole: Pick<UsageCharge, 'inputTokens' | 'outputTokens'>, used: TokenUsage) {
  const { requests = [] } = used;
  const adds = (key: 'inputTokens' | 'outputTokens') => requests.every((request) => request[key] !== undefined) && requests.reduce((sum, request) => sum + request[key]!, 0) === whole[key];
  const cached = (key: 'cacheReadTokens' | 'cacheWriteTokens') => requests.reduce((sum, request) => sum + (request[key] ?? 0), 0) === (used[key] ?? 0);
  if (requests.length > 1 && adds('inputTokens') && adds('outputTokens') && cached('cacheReadTokens') && cached('cacheWriteTokens')) {
    const costs = requests.map((request) => estimate(rate, { inputTokens: request.inputTokens!, outputTokens: request.outputTokens! }, request.cacheReadTokens, request.cacheWriteTokens));
    if (costs.every((cost) => cost !== null)) return costs.reduce((sum, cost) => sum + cost, 0);
  }
  return estimate(rate, whole, used.cacheReadTokens, used.cacheWriteTokens);
}

export class UsageStore {
  constructor(private readonly db: Database, private readonly catalog: ModelCatalog) {}

  record(operation: UsageOperation, provider: string, model: string, used: TokenUsage, threadId?: string, dimension?: { datasetId?: string; lensId?: string }, metrics?: { durationMs: number; errorCode?: string }): UsageCharge {
    const inputTokens = used.inputTokens ?? null;
    const outputTokens = used.outputTokens ?? null;
    const totalTokens = used.totalTokens ?? (inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens);
    const tokens = { inputTokens, outputTokens, totalTokens, costUsd: null };
    const modelName = redactStoredText(model);
    const cost = FREE.has(provider) ? 0 : together(this.rate(provider, model), tokens, used);
    const nanos = cost === null ? null : Math.round(cost * DOLLAR);
    const costNanos = nanos !== null && Number.isSafeInteger(nanos) ? nanos : null;
    const { low } = this.db.query(`INSERT INTO ai_usage (ts, operation, provider, model, input_tokens, output_tokens, total_tokens, cost_nanos, thread_id, dataset_id, lens_id, duration_ms, error_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${LOW} AS low`)
      .get(Date.now(), operation, provider, modelName, inputTokens, outputTokens, totalTokens, costNanos, threadId ?? null, dimension?.datasetId ?? null, dimension?.lensId ?? null, metrics?.durationMs ?? null,
        metrics?.errorCode ? redactStoredText(metrics.errorCode) : null) as { low: number | null };
    return { ...tokens, costUsd: costNanos === null ? null : costNanos / DOLLAR, ...(low ? { atLeast: 1 } : {}) };
  }

  private rate(provider: string, model: string): Rate | undefined {
    return this.catalog.get().models.find((entry) => entry.id === model
      || (entry.provider === provider && entry.model === model)) ?? cloudRate(provider, model);
  }

  /**
   * What requests of unknown cost come to in dollars at the ordinary prices, as if nothing had been read again. A limit
   * counts this, so that it does not pass over them. Without any price, or without both counts, nothing can be said.
   */
  uncounted(start: number, end: number) {
    const rows = this.db.query(`SELECT provider, model, input_tokens AS inputTokens, output_tokens AS outputTokens, count(*) AS n FROM ai_usage
      WHERE ts >= ? AND ts < ? AND cost_nanos IS NULL AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL
      GROUP BY 1, 2, 3, 4`).all(start, end) as (Pick<UsageCharge, 'inputTokens' | 'outputTokens'> & { provider: string; model: string; n: number })[];
    return rows.reduce((sum, { provider, model, n, ...tokens }) => sum + n * (this.ordinary(provider, model, tokens) ?? 0), 0);
  }

  /** What one request comes to at the ordinary prices, for a limit. Null without a price or a count. */
  ordinary(provider: string, model: string, tokens: Pick<UsageCharge, 'inputTokens' | 'outputTokens'>) {
    return FREE.has(provider) ? 0 : estimate(this.rate(provider, model), tokens);
  }

  /**
   * How fast each local model writes: its fastest answer of some length in the last 30 days. Slower ones
   * also count the time to load the model or to read a long question.
   */
  localSpeeds() {
    return this.db.query(`SELECT provider, model, max(output_tokens * 1000.0 / duration_ms) AS speed FROM ai_usage
      WHERE ts >= ? AND provider IN ('ollama', 'lmstudio') AND output_tokens >= 40 AND duration_ms > 0 AND error_code IS NULL
      GROUP BY provider, model`).all(Date.now() - 30 * DAY) as { provider: string; model: string; speed: number }[];
  }

  overview(days = 30, timezone?: string, range?: { start: number; end: number }): UsageOverview {
    const since = range?.start ?? Date.now() - days * DAY;
    const end = range?.end ?? Date.now();
    const total = this.db.query(`SELECT 'all' AS name, ${TOTALS} FROM ai_usage WHERE ts >= ? AND ts <= ?`).get(since, end) as UsageGroup;
    const aggregate = (column: 'model' | 'provider' | 'operation' | 'dataset_id' | 'lens_id') => this.db.query(`
      SELECT ${column} AS name, ${TOTALS}, ${SPEED} FROM ai_usage WHERE ts >= ? AND ts <= ? AND ${column} IS NOT NULL
      GROUP BY ${column} ORDER BY costUsd DESC, requests DESC, name LIMIT 100`).all(since, end) as UsageGroup[];
    let formatter: Intl.DateTimeFormat;
    try {
      formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      formatter = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
    }
    const byHour = this.db.query(`
      SELECT ts / 900000 * 900000 AS bucket, ${TOTALS} FROM ai_usage WHERE ts >= ? AND ts <= ?
      GROUP BY bucket ORDER BY bucket`).all(since, end) as (Omit<UsageGroup, 'name'> & { bucket: number })[];
    const grouped = new Map<string, UsageGroup>();
    for (const { bucket, ...group } of byHour) {
      const name = formatter.format(bucket);
      const current = grouped.get(name);
      if (!current) {
        grouped.set(name, { name, ...group });
        continue;
      }
      current.requests += group.requests;
      current.unpriced += group.unpriced;
      for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'costUsd', 'atLeast'] as const) {
        if (group[key] != null) current[key] = (current[key] ?? 0) + group[key];
      }
    }
    return {
      total, days: [...grouped.values()], providers: aggregate('provider'), models: aggregate('model'),
      operations: aggregate('operation'), datasets: aggregate('dataset_id'), lenses: aggregate('lens_id'),
    };
  }

  dailyTotals(start: number, end: number) {
    return this.db.query(`
      SELECT date(ts / 1000, 'unixepoch') AS name, sum(requests) AS requests, sum(unpriced) AS unpriced,
        sum(input_tokens) AS inputTokens, sum(output_tokens) AS outputTokens, sum(total_tokens) AS totalTokens,
        sum(cost_nanos) / ${DOLLAR}.0 AS costUsd
      FROM usage_daily WHERE ts >= ? AND ts <= ? GROUP BY ts ORDER BY ts
    `).all(Math.floor(start / DAY) * DAY, end) as UsageGroup[];
  }

  events(filter: { start: number; end: number; before: number; dimension?: UsageDimension; name?: string }) {
    const column = filter.dimension ? USAGE_DIMENSIONS[filter.dimension] : undefined;
    const clause = column && filter.name ? `AND ${column} = ?` : '';
    const rows = this.db.query(`
      SELECT id, ts, provider, model, operation, input_tokens AS inputTokens, output_tokens AS outputTokens,
        total_tokens AS totalTokens, cost_nanos / ${DOLLAR}.0 AS costUsd, nullif(${LOW}, 0) AS atLeast, thread_id AS threadId,
        dataset_id AS datasetId, lens_id AS lensId, duration_ms AS durationMs, error_code AS errorCode
      FROM ai_usage WHERE ts >= ? AND ts <= ? AND id < ? ${clause}
      ORDER BY id DESC LIMIT 101
    `).all(filter.start, filter.end, filter.before, ...(clause ? [filter.name!] : [])) as UsageEvent[];
    // Shown as it is to the person, so a row says this only when it is so.
    for (const row of rows) if (!row.atLeast) delete row.atLeast;
    return { events: rows.slice(0, 100), next: rows.length > 100 ? rows[99]!.id : null };
  }

  /** How many requests in this time may have cost more than counted. */
  low(start: number, end: number) {
    return (this.db.query(`SELECT count(*) AS n FROM ai_usage WHERE ts >= ? AND ts < ? AND ${LOW}`).get(start, end) as { n: number }).n;
  }

  thread(id: string): UsageGroup {
    return this.db.query(`SELECT 'thread' AS name, ${TOTALS} FROM ai_usage WHERE thread_id = ?`).get(id) as UsageGroup;
  }
}
