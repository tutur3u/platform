import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import type { FieldEvidence, Lens } from './history-types';
import presets from './lens-presets.json';

export const LENS_PRESETS: Lens[] = presets;
const schema = z.object({
  id: z.string().uuid().optional(), name: z.string().trim().min(1).max(90), goal: z.string().trim().min(1).max(600),
  labels: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.string().trim().min(1).max(90)).refine((items) => Object.keys(items).length <= 40).optional(),
  important: z.array(z.string().trim().min(1).max(90)).max(40),
  vocabulary: z.array(z.string().trim().min(1).max(90)).max(40),
  halfLifeDays: z.number().int().min(1).max(36500).nullable(),
});

export class LensStore {
  constructor(private readonly store: Store) {}

  all() {
    const rows = this.store.db.query('SELECT body FROM data_lenses ORDER BY rowid').all() as { body: string }[];
    return [...LENS_PRESETS, ...rows.map(({ body }) => JSON.parse(body) as Lens)];
  }

  get(id: string) {
    const preset = LENS_PRESETS.find((item) => item.id === id);
    if (preset) return preset;
    const row = this.store.db.query('SELECT body FROM data_lenses WHERE id = ?').get(id) as { body: string } | null;
    if (!row) throw new LumenError('data_lens_missing', 404);
    return JSON.parse(row.body) as Lens;
  }

  forCollection(id: string) {
    const row = this.store.db.query('SELECT lens_id AS id FROM data_collection_lenses WHERE collection_id = ?')
      .get(id) as { id: string } | null;
    return this.get(row?.id ?? 'personal');
  }

  save(input: unknown) {
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new LumenError('data_lens_invalid');
    const { id, ...body } = parsed.data;
    if (!id && this.all().length >= 100) throw new LumenError('limit_reached');
    const safe = JSON.stringify(body);
    if (redactStoredText(safe) !== safe) throw new LumenError('data_lens_invalid');
    const previous = id ? this.get(id) : undefined;
    const value = { ...body, id: id ?? randomUUID(), version: (previous?.version ?? 0) + 1 };
    this.store.db.query('INSERT OR REPLACE INTO data_lenses (id, version, body) VALUES (?, ?, ?)').run(value.id, value.version, JSON.stringify(value));
    return value;
  }

  assign(collectionId: string, lensId: string) {
    const collection = this.store.getCollection(collectionId);
    const lens = this.get(lensId);
    this.store.db.transaction(() => {
      this.store.db.query('INSERT OR REPLACE INTO data_collection_lenses VALUES (?, ?)').run(collectionId, lens.id);
      const rows = this.store.db.query('SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0').all(collectionId) as { id: string; data: string }[];
      const insert = this.store.db.query(`
        INSERT INTO record_versions (record_id, collection_id, ts, data, deleted, actor, kind, lens, fields, score, raw_id, model, base_version)
        SELECT ?, ?, ?, ?, 0, 'user', 'lens', ?, ?, ?, raw_id, model, id FROM record_versions WHERE record_id = ? ORDER BY id DESC LIMIT 1
      `);
      const now = Date.now();
      for (const row of rows) {
        const evidence = scoreFields(collection.fields, JSON.parse(row.data), lens);
        const last = this.store.db.query('SELECT fields FROM record_versions WHERE record_id = ? ORDER BY id DESC LIMIT 1')
          .get(row.id) as { fields: string | null } | null;
        if (last?.fields) {
          for (const [key, prior] of Object.entries(JSON.parse(last.fields) as Record<string, FieldEvidence>)) {
            if (evidence[key]) evidence[key] = { ...prior, relevance: evidence[key].relevance, reason: 'lens' };
          }
        }
        insert.run(row.id, collectionId, now, row.data, JSON.stringify(lens), JSON.stringify(evidence), recordScore(evidence), row.id);
      }
    })();
    return lens;
  }
}

export function scoreFields(fields: Field[], data: RecordData, lens: Lens): Record<string, FieldEvidence> {
  const important = new Set(lens.important.map((item) => item.toLowerCase()));
  return Object.fromEntries(fields.map((field) => {
    const value = data[field.key];
    const filled = value !== null && value !== undefined && value !== '';
    const relevant = important.has(field.key.toLowerCase()) || important.has((lens.labels?.[field.key] ?? field.label).toLowerCase());
    return [field.key, { confidence: null, relevance: filled ? (relevant ? 1 : 0.45) : 0, reason: !filled ? 'missing' : relevant ? 'important' : 'secondary' }];
  }));
}

export function recordScore(evidence: Record<string, FieldEvidence>) {
  const values = Object.values(evidence);
  return values.reduce((sum, value) => sum + (value.relevance ?? 0), 0) / Math.max(1, values.length);
}

export function decayedScore(score: number, days: number, halfLifeDays: number | null) {
  return halfLifeDays ? score * 2 ** (-Math.max(0, days) / halfLifeDays) : score;
}
