import type { Database } from 'bun:sqlite';
import { decayedScore, LENS_PRESETS } from '../data/lenses';
import { localDay } from '../guidance/facts';
import type { Store } from '../db/store';
import type { Logger } from '../logs/logger';
import type { Fetch } from '../net/pinned-fetch';
import type { UsageStore } from '../usage/service';
import { budgetAlert, budgetAmount, budgetCurrency, monthAhead, type Budget, type BudgetCurrency } from './budget';
import { ExchangeRates } from './exchange-rates';
import { isFree } from './free';
import { usageHours } from './hours';
import type { DatasetUsage, InsightDay, Insights, RelevanceChange, StorageUsage } from './types';

const DAY = 86_400_000;
const BYTES = (column: string) => `coalesce(sum(length(CAST(${column} AS BLOB))), 0)`;

export class InsightsService {
  private readonly db: Database;
  private readonly rates: ExchangeRates;

  constructor(private readonly store: Store, private readonly usage: UsageStore, private readonly logger: Logger, fetcher?: Fetch) {
    this.db = store.db;
    this.rates = new ExchangeRates(store, fetcher);
  }

  storage(dataset?: string): StorageUsage {
    const args = dataset ?? null;
    const raw = (media: boolean) => this.scalar(`
      SELECT coalesce(sum(bytes), 0) AS n FROM raw_blobs WHERE hash IN (
        SELECT hash FROM raw_inputs WHERE (kind = 'media') = ? AND (? IS NULL OR collection_id = ?)
      )`, Number(media), args, args);
    const processed = this.scalar(`SELECT ${BYTES('data')} AS n FROM records WHERE deleted = 0 AND (? IS NULL OR collection_id = ?)`, args, args);
    const versions = this.scalar(`SELECT ${BYTES("data || coalesce(lens, '') || coalesce(fields, '')")} AS n
      FROM record_versions WHERE (? IS NULL OR collection_id = ?)`, args, args);
    const embeddings = this.scalar(`SELECT ${BYTES('vector')} AS n FROM embeddings
      JOIN records ON records.id = embeddings.record_id WHERE (? IS NULL OR collection_id = ?)`, args, args);
    const pageSize = this.db.query('PRAGMA page_size').get() as { page_size: number };
    const pages = this.db.query('PRAGMA freelist_count').get() as { freelist_count: number };
    return { raw: raw(false), processed, versions, embeddings, media: raw(true), reclaimable: dataset ? 0 : pageSize.page_size * pages.freelist_count };
  }

  saveBudget(monthly: number | null, currency: BudgetCurrency) {
    this.store.settingsTogether(() => {
      this.store.setSetting('budget.monthly', monthly === null ? null : String(monthly));
      this.store.setSetting('budget.currency', monthly === null || currency === 'USD' ? null : currency);
    });
    return this.budget();
  }

  async budget(): Promise<Budget> {
    const value = Number(this.store.getSetting('budget.monthly'));
    const monthly = Number.isFinite(value) && value > 0 ? value : null;
    const currency = monthly === null ? 'USD' : budgetCurrency(this.store.getSetting('budget.currency')) ?? 'USD';
    const quote = await this.rates.quote(currency);
    const now = new Date();
    const month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const totals = this.db.query(`
      SELECT coalesce(sum(cost_nanos), 0) AS nanos, coalesce(sum(unpriced), 0) AS unpriced, count(DISTINCT ts) AS days,
        (SELECT min(ts) FROM usage_daily) AS first
      FROM usage_daily WHERE ts >= ? AND ts < ?
    `).get(month, end) as { nanos: number; unpriced: number; days: number; first: number | null };
    const dollars = totals.nanos / 1_000_000_000;
    const { times, enough } = monthAhead({ start: month, end, now: now.getTime(), first: totals.first, days: totals.days });
    const uncounted = this.usage.uncounted(month, end);
    const inCurrency = (amount: number) => budgetAmount(amount, { currency, quote });
    return {
      monthly, currency, spent: dollars, projection: dollars * times, enough, quote, unpriced: totals.unpriced, uncounted, atLeast: this.usage.low(month, end),
      alert: budgetAlert(monthly, inCurrency(dollars + uncounted), inCurrency((dollars + uncounted) * times), enough),
    };
  }

  async overview(start: number, end: number, timezone?: string): Promise<Insights> {
    const budget = await this.budget();
    const storage = this.storage();
    const usage = this.usage.overview(30, timezone, { start, end });
    const health = {
      raw: this.scalar('SELECT count(*) AS n FROM raw_inputs'),
      pending: this.scalar(`SELECT count(*) AS n FROM raw_inputs i JOIN raw_extracts x ON x.raw_id = i.id
        WHERE x.text IS NOT NULL AND length(trim(x.text)) > 0
        AND NOT EXISTS (SELECT 1 FROM raw_reviews r WHERE r.raw_id = i.id)`),
      review: this.scalar("SELECT count(*) AS n FROM raw_reviews WHERE state = 'review'"),
      records: this.scalar('SELECT count(*) AS n FROM records WHERE deleted = 0'),
      links: this.scalar('SELECT count(*) AS n FROM links WHERE target_id IS NOT NULL'),
      stale: this.scalar(`SELECT count(*) AS n FROM record_versions
        WHERE id IN (SELECT max(id) FROM record_versions GROUP BY record_id) AND deleted = 0
        AND json_extract(lens, '$.halfLifeDays') > 0 AND ts < ? - json_extract(lens, '$.halfLifeDays') * ?`, Date.now(), DAY),
    };
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const todayUsage = this.usage.dailyTotals(now, now)[0];
    this.db.query(`
      INSERT INTO insight_daily VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day) DO UPDATE SET ts = excluded.ts, raw_bytes = excluded.raw_bytes, record_bytes = excluded.record_bytes,
        version_bytes = excluded.version_bytes, embedding_bytes = excluded.embedding_bytes, media_bytes = excluded.media_bytes,
        links = excluded.links, records = excluded.records, review = excluded.review, requests = excluded.requests, cost_usd = excluded.cost_usd
    `).run(today, now, storage.raw, storage.processed, storage.versions, storage.embeddings, storage.media,
      health.links, health.records, health.review, todayUsage?.requests ?? 0, todayUsage?.costUsd ?? null);
    const trends = this.db.query(`
      SELECT day, raw_bytes AS raw, record_bytes AS processed, version_bytes AS versions, embedding_bytes AS embeddings,
        media_bytes AS media, links, records, review, requests, cost_usd AS costUsd FROM insight_daily
      WHERE ts >= ? AND ts <= ? ORDER BY day
    `).all(start, Math.floor(end / DAY) === Math.floor(now / DAY) ? now : end) as InsightDay[];
    const growth = this.db.query('SELECT day, records FROM mind_days WHERE day >= ? AND day <= ? ORDER BY day')
      .all(localDay(start), localDay(end)) as Insights['growth'];
    const largest = this.db.query(`
      SELECT i.id, i.title AS name, b.bytes AS size, i.collection_id AS dataset
      FROM raw_inputs i JOIN raw_blobs b ON i.hash = b.hash ORDER BY b.bytes DESC LIMIT 30
    `).all() as Insights['largest'];
    const localRequests = usage.providers.reduce((sum, item) => sum + (isFree(item.name) ? item.requests : 0), 0);
    const datasets: DatasetUsage[] = this.store.listCollections().map(({ id, name }) => ({ id, name, ...this.storage(id) }));
    return {
      usage, dailyUsage: this.usage.dailyTotals(start, end), storage, health, largest, datasets, trends, growth, budget, localRequests, cloudRequests: usage.total.requests - localRequests, names: this.names(), ...(end - start < 25 * 3_600_000 ? { hours: usageHours(this.db, start, end, timezone) } : {}), modelProviders: this.modelProviders(start, end),
      relevance: this.relevance(start, end), diagnostics: this.logger.analytics(start, end),
    };
  }

  /** Where each model ran. Its name alone does not say whether it was on this computer. */
  private modelProviders(start: number, end: number) {
    const rows = this.db.query('SELECT DISTINCT model, provider FROM ai_usage WHERE ts >= ? AND ts <= ? ORDER BY provider').all(start, end) as { model: string; provider: string }[];
    const found: Insights['modelProviders'] = {};
    for (const { model, provider } of rows) (found[model] ??= []).push(provider);
    return found;
  }

  /** Names for what usage keeps only as an id. */
  private names(): Insights['names'] {
    const lenses = this.db.query("SELECT id, json_extract(body, '$.name') AS name FROM data_lenses").all() as { id: string; name: string }[];
    return { lenses: Object.fromEntries([...LENS_PRESETS, ...lenses].map(({ id, name }) => [id, name])) };
  }

  relevance(start: number, end: number, collectionId?: string) {
    const rows = this.db.query(`
      SELECT v.record_id AS recordId, v.collection_id AS collectionId, v.ts AS "when",
        CAST(json_extract(v.data, '$.' || json_extract(c.fields, '$[0].key')) AS TEXT) AS title,
        v.score, v.fields, v.lens, v.kind, p.score AS earlier, p.fields AS earlierFields, p.lens AS earlierLens
      FROM record_versions v JOIN collections c ON c.id = v.collection_id
      LEFT JOIN record_versions p ON p.id = (
        SELECT id FROM record_versions WHERE record_id = v.record_id AND id < v.id AND score IS NOT NULL
        ORDER BY id DESC LIMIT 1
      )
      WHERE v.ts <= ? AND (v.ts >= ? OR json_extract(v.lens, '$.halfLifeDays') > 0) AND v.score IS NOT NULL AND v.deleted = 0
        AND (? IS NULL OR v.collection_id = ?)
        AND v.id IN (SELECT max(id) FROM record_versions WHERE ts <= ? GROUP BY record_id)
      ORDER BY v.ts DESC LIMIT 300
    `).all(end, start, collectionId ?? null, collectionId ?? null, end) as {
      recordId: string; collectionId: string; title: string; when: number; score: number; fields: string | null;
      earlier: number | null; lens: string | null; earlierLens: string | null; earlierFields: string | null; kind: string;
    }[];
    const changes: RelevanceChange[] = rows.flatMap((row) => {
      const lens = row.lens ? JSON.parse(row.lens) as { id: string; name: string; halfLifeDays: number | null } : null;
      const staleDays = Math.max(0, (end - row.when) / DAY);
      const base = { recordId: row.recordId, collectionId: row.collectionId, title: row.title ?? '', when: row.when, lens: lens?.name ?? '',
        reason: row.kind === 'lens' ? 'lens' : row.kind === 'process' ? 'process' : row.kind === 'relationship' ? 'links' : 'edit' };
      const current = decayedScore(row.score, staleDays, lens?.halfLifeDays ?? null);
      const changes: RelevanceChange[] = [{ ...base, field: null, earlier: row.earlier ?? row.score, current,
        reason: current < row.score ? 'stale' : base.reason }];
      const fields = JSON.parse(row.fields ?? '{}') as Record<string, { relevance: number | null; reason: string }>;
      const earlier = JSON.parse(row.earlierFields ?? '{}') as typeof fields;
      for (const [key, value] of Object.entries(fields)) {
        if (value.relevance === null) continue;
        const current = decayedScore(value.relevance, staleDays, lens?.halfLifeDays ?? null);
        changes.push({ ...base, field: key, earlier: earlier[key]?.relevance ?? value.relevance, current,
          reason: current < value.relevance ? 'stale' : value.reason });
      }
      return changes;
    });
    return changes.filter((entry) => Math.abs(entry.current - entry.earlier) >= 0.005)
      .sort((a, b) => Math.abs(b.current - b.earlier) - Math.abs(a.current - a.earlier)).slice(0, 100);
  }

  private scalar(sql: string, ...params: (string | number | null)[]) {
    return (this.db.query(sql).get(...params) as { n: number }).n;
  }
}
