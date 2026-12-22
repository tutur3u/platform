import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { detect, LIMITS } from './detect';
import type { Comparison, Input, Receipt, Report, Suggestion } from './types';

const dismissed = 'graph.review.dismissed';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function stale(): never { throw new LumenError('learning_stale', 409); }
const keys = z.array(z.string().min(1).max(180)).min(1).max(50);
export const decision = z.object({
  action: z.enum(['apply','undo','dismiss','restore','consolidate']),
  keys,
  copy: z.array(z.string().min(1).max(40)).min(1).max(30).optional(),
  keep: z.enum(['left','right']).optional(),
}).strict();

export class ReviewService {
  private cached?: { version: string; report: Report };
  constructor(private store: Store, private relationships: RelationshipStore) {}

  private ignored() {
    return new Set<string>(JSON.parse(this.store.getSetting(dismissed) ?? '[]'));
  }

  report(collection?: string): Report {
    const db = this.store.db;
    return db.transaction(() => {
      const version = JSON.stringify([collection, db.query('PRAGMA data_version').get(), db.query('SELECT total_changes()').get()]);
      if (this.cached?.version === version) return this.cached.report;
      const report = this.scan(collection);
      this.cached = { version, report };
      return report;
    })();
  }

  private scan(collection?: string): Report {
    const { db, links } = this.store;
    const graph = links.graph(collection, LIMITS.records);
    const selected = JSON.stringify(graph.nodes.map(n => n.id));
    const schema = new Map(this.store.listCollections().map(c => [c.id,c]));
    const input: Input = {records: [], links: [], removed: []};
    const read = db.query('SELECT data, synthetic, updated_at FROM records WHERE id=? AND deleted=0');
    for (const node of graph.nodes) {
      const row = read.get(node.id) as {data:string; synthetic:number; updated_at:number};
      const data = JSON.parse(row.data);
      const fields: Record<string,string> = {};
      let remaining: number = LIMITS.bodyChars;
      for (const field of schema.get(node.collectionId)!.fields.slice(1)) {
        const value = data[field.key];
        if (!remaining || typeof value !== 'string' || !['text','longtext'].includes(field.type)) continue;
        const text = value.slice(0,remaining);
        fields[field.key] = text;
        remaining -= text.length;
      }
      input.records.push({id:node.id, collectionId:node.collectionId, title:redactStoredText(node.title).slice(0,200),
        revision:row.updated_at, synthetic:!!row.synthetic, fields});
      if (node.degree) input.links.push({source:node.id,target:''});
    }
    for (const edge of graph.edges) input.links.push({source:edge.source,target:edge.target});
    const direct = db.query(`WITH visible AS (SELECT value FROM json_each(?))
      SELECT id,source_id AS source,target_id AS target,label,status,updated_at AS revision
      FROM record_relationships WHERE source_id IN visible OR target_id IN visible LIMIT 50001`).all(selected) as
      {id:string;source:string;target:string;label:string;status:string;revision:number}[];
    for (const {source,target,status,id,revision,label} of direct) {
      if (status === 'removed') input.removed.push({source,target});
      else input.links.push({source,target,direct:{id,revision,label:redactStoredText(label)}});
    }
    // Incomplete adjacency could falsely suggest a link the user has already removed.
    if (input.links.length > 50000 || direct.length > 50000) return {items:[],scanned:0,truncated:true};
    const findings = detect(input);
    const ignore = this.ignored();
    const counts = new Map<string,number>();
    const items: Suggestion[] = [];
    for (const f of findings) {
      counts.set(f.kind,(counts.get(f.kind) ?? 0)+1);
      const key = hash([f,schema.get(f.left.collectionId)?.updatedAt,f.right && schema.get(f.right.collectionId)?.updatedAt]);
      if (!ignore.has(key)) items.push({...f,key});
    }
    return {items,scanned:input.records.length,truncated:graph.truncated || [...counts.values()].some(n=>n>=LIMITS.perKind)};
  }

  private pair(item: Suggestion) {
    if (item.kind !== 'duplicate' || !item.right || item.right.collectionId !== item.left.collectionId) stale();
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

  change(request: unknown, collection?: string): Receipt {
    const parsed = decision.safeParse(request);
    if (!parsed.success || new Set(parsed.data.keys).size !== parsed.data.keys.length) throw new LumenError('invalid_request');
    const {action, keys, keep, copy} = parsed.data;
    return this.store.db.transaction((): Receipt => {
      if (action === 'undo') {
        for (const key of keys) {
          const [id,revision,receipt,...rest] = key.split(':');
          if (!id || !revision || !receipt || rest.length) stale();
          const r = this.relationships.get(id);
          if (r.origin !== 'suggestion' || r.originRef !== receipt || r.status !== 'active' || r.updatedAt !== Number(revision)) stale();
          this.relationships.remove(id,r.updatedAt);
        }
        return {changed: keys.length};
      }
      const ignored = this.ignored();
      if (action === 'restore') {
        for (const key of keys) if (!ignored.delete(key)) stale();
        this.store.setSetting(dismissed,JSON.stringify([...ignored]));
        return {changed:keys.length};
      }
      const byKey = new Map(this.scan(collection).items.map(i => [i.key,i]));
      const items = keys.map(key => byKey.get(key) ?? stale());
      if (action === 'dismiss') {
        this.store.setSetting(dismissed,JSON.stringify([...ignored,...keys].slice(-5000)));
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
        return {changed:1};
      }
      const undo: string[] = [];
      for (const item of items) {
        if (item.kind !== 'connect' || !item.right || item.left.synthetic !== item.right.synthetic) stale();
        const receipt = randomUUID();
        const {relationship:r,created} = this.relationships.create({
          sourceId:item.left.id,targetId:item.right.id,origin:'suggestion',originRef:receipt,
        });
        if (!created || r.originRef !== receipt) stale();
        undo.push([r.id,r.updatedAt,receipt].join(':'));
      }
      return {changed:undo.length,undo:{action:'undo',keys:undo}};
    })();
  }
}
