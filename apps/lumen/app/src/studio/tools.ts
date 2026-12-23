import type { Store } from '../db/store';
import { redactStoredText } from '../secrets/redact';
import { type Report, STUDIO_LIMITS, type Tool } from './types';

type Request = { revision: string; collectionId: string; tool: Tool };
type Source = { id: string; version: number; title: string };

function titles(store: Store, collectionId: string) {
  store.getCollection(collectionId);
  // Select only the title column. Never inspect chat turns, activity or old record versions.
  const rows = store.db.query(`
    SELECT r.id, r.updated_at AS version,
      json_extract(r.data, '$.' || json_extract(c.fields, '$[0].key')) AS title
    FROM records r JOIN collections c ON r.collection_id = c.id
    WHERE c.id = ? AND c.deleted = 0 AND r.deleted = 0 AND r.synthetic = 0
    ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`)
    .all(collectionId, STUDIO_LIMITS.records + 1) as Source[];
  const sources: Source[] = [];
  for (const row of rows.slice(0, STUDIO_LIMITS.records)) {
    if (typeof row.title !== 'string' || row.title.length > 240) continue;
    const title = row.title.replace(/\s+/gu, ' ').trim();
    if (title && redactStoredText(title) === title) sources.push({ ...row, title });
  }
  return { sources, scanned: sources.length, limited: rows.length > STUDIO_LIMITS.records };
}

function normalize(title: string) {
  return title.normalize('NFC').toLowerCase();
}

function grouped(sources: Source[]) {
  const groups = new Map<string, { title: string; count: number }>();
  for (const { title } of sources) {
    const key = normalize(title);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { title, count: 1 });
  }
  return groups;
}

function completeness(store: Store, collectionId: string): Report {
  const { fields } = store.getCollection(collectionId);
  const rows = store.db.query(`
    SELECT data FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0
    ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(collectionId, STUDIO_LIMITS.records + 1) as { data: string }[];
  const records = rows.slice(0, STUDIO_LIMITS.records).map((r) => JSON.parse(r.data) as Record<string, unknown>);
  const gaps = fields.map(({ key, label }) => ({
    key, field: redactStoredText(label),
    missing: records.filter((record) => {
      const value = record[key];
      return value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);
    }).length,
  })).filter((row) => row.missing).sort((a, b) => b.missing - a.missing);
  return { tool: 'completeness', scanned: records.length, limited: rows.length > records.length, gaps };
}

/** Fixed, data-only capabilities. No executable manifests, callbacks or model provider. */
export function inspect(store: Store, request: Request): Report {
  if (request.tool === 'completeness') return completeness(store, request.collectionId);
  const { sources, scanned, limited } = titles(store, request.collectionId);
  const groups = [...grouped(sources).values()].filter(({ count }) => count > 1).sort((a, b) => b.count - a.count);
  return { tool: 'duplicates', scanned, limited, groups };
}
