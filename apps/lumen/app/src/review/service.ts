import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RELATIONSHIP_LABEL_MAX, type RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { OldDismissals } from './dismissed';
import { Ideas } from './ideas';
import { line, readMarks, readRecords } from './records';
import type { Comparison, Item, Receipt, Report, Suggestion } from './types';

function stale(): never { throw new LumenError('learning_stale', 409); }
const keys = z.array(z.string().min(1).max(180)).min(1).max(50);
export const decision = z.object({
  action: z.enum(['apply','undo','dismiss','restore','consolidate']),
  keys,
  labels: z.array(z.string().max(RELATIONSHIP_LABEL_MAX)).max(50).optional(),
  copy: z.array(z.string().min(1).max(40)).min(1).max(30).optional(),
  keep: z.enum(['left','right']).optional(),
}).strict();

/** Shows what a model suggested while it still holds, and carries out what the person decides. */
export class ReviewService {
  private cached?: { version: string; report: Report };
  private readonly ideas: Ideas;
  constructor(private store: Store, private relationships: RelationshipStore) { this.ideas = new Ideas(store); }

  /** `only` narrows a review of the whole workspace to several collections. */
  report(collection?: string, only?: readonly string[]): Report {
    const db = this.store.db;
    return db.transaction(() => {
      const version = JSON.stringify([collection, only, db.query('PRAGMA data_version').get(), db.query('SELECT total_changes()').get()]);
      if (this.cached?.version === version) return this.cached.report;
      const report = this.scan(collection, only);
      this.cached = { version, report };
      return report;
    })();
  }

  private scan(collection?: string, only?: readonly string[]): Report {
    const { db } = this.store;
    const { records, truncated } = readRecords(this.store, collection ? [collection] : only);
    const marks = readMarks(this.store);
    const scanned = [...records.values()].filter((record) => marks.get(record.id) === record.hash).length;
    const { n: unlinked } = db.query(`SELECT count(*) AS n FROM json_each(?) ids WHERE NOT EXISTS (
        SELECT 1 FROM links WHERE (source_id = ids.value AND target_id IS NOT NULL) OR target_id = ids.value)
      AND NOT EXISTS (SELECT 1 FROM record_relationships WHERE status = 'active' AND (source_id = ids.value OR target_id = ids.value))`)
      .get(JSON.stringify([...records.keys()])) as { n: number };
    const link = db.query(`SELECT id, updated_at AS revision, label FROM record_relationships
      WHERE source_id = ? AND target_id = ? AND label = ? AND status = 'active' LIMIT 1`);
    const items: Suggestion[] = [];
    for (const idea of this.ideas.open()) {
      const [left, right] = [records.get(idea.source), records.get(idea.target)];
      if (!left || !right) continue;
      // Either record says something else now, so the suggestion waits for the model to read it again.
      if (idea.hashes ? idea.hashes[0] !== left.hash || idea.hashes[1] !== right.hash : Math.max(left.revision, right.revision) > idea.createdAt) continue;
      const saved = idea.kind === 'verify' ? link.get(left.id, right.id, idea.label) as Suggestion['link'] | null : undefined;
      if (idea.kind === 'verify' ? !saved : this.relationships.linked(left.id, right.id)) continue;
      const item = (record: typeof left): Item => ({
        id: record.id, title: redactStoredText(record.title).slice(0, 200), collectionId: record.collectionId, revision: record.revision, synthetic: false,
      });
      items.push({
        key: idea.id, kind: idea.kind, left: item(left), right: item(right), label: idea.label, reason: idea.reason,
        confidence: idea.confidence, strong: idea.confidence === 'clear', ...(saved ? { link: saved } : {}),
      });
    }
    items.sort((a, b) => Number(b.strong) - Number(a.strong));
    return { items, scanned, unread: records.size - scanned, unlinked, truncated };
  }

  private pair(item: Suggestion) {
    if (item.kind !== 'duplicate' || item.right.collectionId !== item.left.collectionId) stale();
    const left = this.store.getRecord(item.left.id);
    const right = this.store.getRecord(item.right.id);
    if (left.updatedAt !== item.left.revision || right.updatedAt !== item.right.revision) stale();
    const fields = this.store.getCollection(left.collectionId).fields;
    const different = fields.filter(f => f.type !== 'relation' && left.data[f.key] !== right.data[f.key]);
    return {left,right,fields,different};
  }

  compare(key: string, collection?: string): Comparison {
    return this.store.db.transaction(() => {
      const item = this.report(collection).items.find(i => i.key===key) ?? stale();
      const {left,right,different} = this.pair(item);
      return { key, fields: different.map(({key,...field}) => {
        const a = String(left.data[key] ?? '');
        const b = String(right.data[key] ?? '');
        const safeA = redactStoredText(a);
        const safeB = redactStoredText(b);
        return {key,name:field.label,left:safeA,right:safeB,canCopy:a===safeA && b===safeB};
      })};
    })();
  }

  /** Whether only the person may link this pair, because they separated it or may have refused it before. */
  unsure(item: Suggestion) {
    const separated = this.store.db.query("SELECT 1 FROM record_relationships WHERE status = 'removed' AND ((source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?))")
      .get(item.left.id, item.right.id, item.right.id, item.left.id);
    return Boolean(separated) || new OldDismissals(this.store).unsure(item.left.id, item.right.id);
  }

  /** Saves suggestions from the current report as links, under the label the model gave them. */
  link(items: Suggestion[], originRef: string) {
    return this.store.db.transaction(() => items.flatMap((item) => {
      if (item.kind !== 'connect') return [];
      if (this.relationships.linked(item.left.id, item.right.id)) return [];
      const { relationship, created } = this.relationships.create({
        sourceId: item.left.id, targetId: item.right.id, label: item.label, origin: 'suggestion', originRef,
      });
      this.ideas.move(item.key, 'open', 'accepted');
      return created ? [relationship] : [];
    }))();
  }

  /** `by` is who answered: the person in Lumen, or a program connected through MCP. Each link keeps it in its receipt. */
  change(request: unknown, collection?: string, by: 'app' | 'mcp' = 'app'): Receipt {
    const parsed = decision.safeParse(request);
    if (!parsed.success || new Set(parsed.data.keys).size !== parsed.data.keys.length) throw new LumenError('invalid_request');
    const {action, keys, keep, copy, labels} = parsed.data;
    if (labels && (action !== 'apply' || labels.length !== keys.length)) throw new LumenError('invalid_request');
    return this.store.db.transaction((): Receipt => {
      if (action === 'undo') {
        let changed = 0;
        for (const key of keys) {
          const [id,revision,receipt,...rest] = key.split(':');
          if (!id || !revision || !receipt || rest.length) stale();
          // Gone with a record that was deleted for good.
          const r = this.relationships.find(id);
          if (!r) continue;
          if (r.origin !== 'suggestion' || r.originRef !== receipt || r.status !== 'active' || r.updatedAt !== Number(revision)) stale();
          this.relationships.remove(id,r.updatedAt);
          changed += 1;
        }
        return {changed};
      }
      if (action === 'restore') {
        const old = new OldDismissals(this.store);
        const kept = old.keys();
        for (const key of keys) if (!kept.has(key) && !this.ideas.move(key, 'skipped', 'open')) stale();
        if (kept.size) old.drop(keys);
        return {changed:keys.length};
      }
      const byKey = new Map(this.scan(collection).items.map(i => [i.key,i]));
      const items = keys.map(key => byKey.get(key) ?? stale());
      if (action === 'dismiss') {
        for (const key of keys) this.ideas.move(key, 'open', 'skipped');
        return {changed:items.length,undo:{action:'restore',keys}};
      }
      if (action === 'consolidate') {
        if (items.length !== 1 || !keep || !copy) throw new LumenError('invalid_request');
        const {left,right,fields,different} = this.pair(items[0]!);
        const [target,source] = keep==='left' ? [left,right] : [right,left];
        const data = {...target.data};
        if (Object.keys(data).some(k => !fields.some(f => f.key===k))) stale();
        for (const key of copy) {
          if (!different.some(f=>f.key===key)) stale();
          const value = source.data[key];
          if (value == null || value === '' || redactStoredText(String(value)) !== String(value)) stale();
          data[key]=value;
        }
        this.store.updateRecord(target.id,data);
        this.ideas.move(items[0]!.key, 'open', 'accepted');
        return {changed:1};
      }
      const undo: string[] = [];
      for (const [index, item] of items.entries()) {
        if (item.kind !== 'connect') stale();
        const receipt = `${by}-${randomUUID()}`;
        const {relationship:r,created} = this.relationships.create({
          sourceId:item.left.id,targetId:item.right.id,label:line(labels?.[index] ?? item.label, RELATIONSHIP_LABEL_MAX),origin:'suggestion',originRef:receipt,
        });
        if (!created || r.originRef !== receipt) stale();
        this.ideas.move(item.key, 'open', 'accepted');
        undo.push([r.id,r.updatedAt,receipt].join(':'));
      }
      return {changed:undo.length,undo:{action:'undo',keys:undo}};
    })();
  }
}
