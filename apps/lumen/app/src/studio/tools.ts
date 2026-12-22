import { createHmac, randomBytes } from 'node:crypto';
import { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { type Proposal, type Report, STUDIO_LIMITS, type Tool } from './types';

type Request = { revision: string; collectionId: string; tool: Tool };
type Source = { id: string; version: number; title: string };
type Candidate = Proposal & { sourceId: string; targetId: string };
const REVIEW_MS = 15 * 60_000;
const keys = new WeakMap<Store['db'], Buffer>();

/** Restarting or closing a project invalidates outstanding reviews. No source text is saved. */
function reviewKey(store: Store) {
  let key = keys.get(store.db);
  if (!key) {
    key = randomBytes(32);
    keys.set(store.db, key);
  }
  return key;
}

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

function candidates(store: Store, request: Request, sources: Source[], expires: number) {
  const relationships = new RelationshipStore(store.db, store.links);
  // The regular link editor can restore removed rows. Dreaming must never do that.
  const previous = store.db.query(`SELECT 1 FROM record_relationships
    WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?) LIMIT 1`);
  const groups = grouped(sources);
  const unique = sources.filter((source) => groups.get(normalize(source.title))?.count === 1);
  const tokens = unique.map(({ title }) => new Set(
    (normalize(title).match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => word.length <= 40).slice(0, 24)
  ));
  const matches: { a: Source; b: Source; common: string[] }[] = [];
  for (const [i, a] of unique.entries()) {
    for (let j = i + 1; j < unique.length; j++) {
      const common = [...tokens[i]!].filter((word) => tokens[j]!.has(word));
      if (common.length >= 2) matches.push({ a, b: unique[j]!, common });
    }
  }
  matches.sort((a, b) => b.common.length - a.common.length);
  const proposals: Candidate[] = [];
  for (const { a, b, common } of matches.slice(0, 80)) {
    if (previous.get(a.id, b.id, b.id, a.id) || relationships.linked(a.id, b.id)) continue;
    const id = createHmac('sha256', reviewKey(store))
      .update(JSON.stringify([request.revision, request.collectionId, expires, a, b])).digest('hex');
    proposals.push({ id, sourceId: a.id, targetId: b.id, left: a.title, right: b.title, common: common.slice(0, 4) });
    if (proposals.length === 10) break;
  }
  return proposals;
}

/** Fixed, data-only capabilities. No executable manifests, callbacks or model provider. */
export function inspect(store: Store, request: Request, now: number): Report {
  if (request.tool === 'completeness') return completeness(store, request.collectionId);
  const { sources, scanned, limited } = titles(store, request.collectionId);
  if (request.tool === 'duplicates') {
    const groups = [...grouped(sources).values()].filter(({ count }) => count > 1).sort((a, b) => b.count - a.count);
    return { tool: 'duplicates', scanned, limited, groups };
  }
  const expires = now + REVIEW_MS;
  const proposals = candidates(store, request, sources, expires)
    .map(({ id, left, right, common }) => ({ id, left, right, common }));
  return { tool: 'dreaming', scanned, limited, proposals, expires };
}

/** Called inside the same immediate transaction as the consent and revision check. */
export function acceptProposal(store: Store, request: Request & { id: string; expires: number }, now: number) {
  if (request.expires <= now || request.expires > now + REVIEW_MS) throw new LumenError('studio_stale', 409);
  const { sources } = titles(store, request.collectionId);
  const match = candidates(store, request, sources, request.expires).find((item) => item.id === request.id);
  if (!match) throw new LumenError('studio_stale', 409);
  const { sourceId, targetId } = match;
  const link = new RelationshipStore(store.db, store.links).create({
    sourceId, targetId, origin: 'suggestion', originRef: 'studio.dreaming',
  });
  if (!link.created) throw new LumenError('studio_stale', 409);
  return { relationshipId: link.relationship.id };
}
