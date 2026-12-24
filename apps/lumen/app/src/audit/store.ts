import type { Database } from 'bun:sqlite';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { writePrivateFile } from '../server/token';
import { auditMatches } from './search';

export interface AuditInput {
  actor: 'user' | 'model' | 'import' | 'system';
  action: string;
  entity?: string | null;
  beforeRef?: string | null;
  afterRef?: string | null;
  outcome: string;
}

export interface AuditEvent extends AuditInput {
  id: number;
  ts: number;
  previousHash: string;
  hash: string;
}

export interface AuditCheckpoint {
  id: number; ts: number; hash: string; publicKey: string; signature: string;
}

const INITIAL = '0'.repeat(64);
const COLUMNS = 'id, ts, actor, action, entity, before_ref AS beforeRef, after_ref AS afterRef, outcome, previous_hash AS previousHash, hash';
const CHECKPOINT = 'id, ts, hash, public_key AS publicKey, signature';
const fields = (event: AuditInput & { ts: number; id: number; previousHash: string }) =>
  JSON.stringify([event.id, event.ts, event.actor, event.action, event.entity ?? null, event.beforeRef ?? null, event.afterRef ?? null, event.outcome, event.previousHash]);
const digest = (event: Parameters<typeof fields>[0]) => createHash('sha256').update(fields(event)).digest('hex');
const checkpointText = (cp: Pick<AuditCheckpoint, 'id' | 'ts' | 'hash'>) => Buffer.from(JSON.stringify([cp.id, cp.ts, cp.hash]));

export class AuditStore {
  private readonly keyFile;

  constructor(private readonly db: Database, home: string) {
    this.keyFile = join(home, 'audit-signing.pem');
  }

  append(input: AuditInput) {
    this.db.transaction(() => {
      const previous = this.db.query('SELECT id, hash, ts FROM audit_events ORDER BY id DESC LIMIT 1').get() as { id: number; hash: string; ts: number } | null;
      const checkpoint = previous ? null : this.checkpoint();
      const anchor = previous ?? checkpoint;
      const safe = (value: string | null | undefined) => value == null ? null : redactStoredText(value);
      const row = { ...input, action: redactStoredText(input.action), entity: safe(input.entity),
        beforeRef: safe(input.beforeRef), afterRef: safe(input.afterRef), outcome: redactStoredText(input.outcome), id: (anchor?.id ?? 0) + 1, ts: Math.max(Date.now(), anchor?.ts ?? 0), previousHash: anchor?.hash ?? INITIAL };
      this.db.query('INSERT INTO audit_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        row.id, row.ts, row.actor, row.action, row.entity ?? null, row.beforeRef ?? null, row.afterRef ?? null, row.outcome,
        row.previousHash, digest(row),
      );
    }).immediate();
  }

  checkpoint() {
    return this.db.query(`SELECT ${CHECKPOINT} FROM audit_checkpoints ORDER BY id DESC LIMIT 1`).get() as AuditCheckpoint | null;
  }

  list(filters: { q?: string; actor?: string; after?: number; before?: number; actions?: string[] }, limit = 500) {
    const query = filters.q?.slice(0, 160).trim() ?? '';
    const words = auditMatches(query);
    return this.db.query(`
      SELECT ${COLUMNS} FROM audit_events
      WHERE (? = '' OR instr(lower(action || ' ' || coalesce(entity, '') || ' ' || outcome), lower(?))
          OR outcome IN (SELECT value FROM json_each(?))
          OR (outcome = 'accepted' AND action IN (SELECT value FROM json_each(?)))
          OR (outcome <> 'accepted' AND action IN (SELECT value FROM json_each(?)))
          OR actor IN (SELECT value FROM json_each(?)))
        AND (? IS NULL OR actor = ?) AND ts >= ? AND ts <= ?
        AND (? IS NULL OR action IN (SELECT value FROM json_each(?)))
      ORDER BY id DESC LIMIT ?
    `).all(query, query, JSON.stringify(words.outcomes), JSON.stringify(words.done), JSON.stringify(words.attempted), JSON.stringify(words.actors), filters.actor ?? null, filters.actor ?? null, filters.after ?? 0,
      filters.before ?? Number.MAX_SAFE_INTEGER, ...Array<string | null>(2).fill(filters.actions ? JSON.stringify(filters.actions) : null), limit) as AuditEvent[];
  }

  verify() {
    const checkpoint = this.checkpoint();
    let previous = checkpoint?.hash ?? INITIAL;
    let id = checkpoint?.id ?? 0;
    if (checkpoint && !this.signatureValid(checkpoint)) return { valid: false, id };
    for (const item of this.db.query(`SELECT ${COLUMNS} FROM audit_events ORDER BY id`).iterate()) {
      const row = item as AuditEvent;
      if (row.id !== id + 1 || row.previousHash !== previous || digest(row) !== row.hash) return { valid: false, id: row.id };
      previous = row.hash;
      id = row.id;
    }
    return { valid: true, id };
  }

  prune(cutoff: number) {
    return this.db.transaction(() => {
      if (!this.verify().valid) throw new LumenError('audit_failed', 409);
      const row = this.db.query('SELECT id, ts, hash FROM audit_events WHERE ts < ? ORDER BY id DESC LIMIT 1')
        .get(cutoff) as Pick<AuditCheckpoint, 'id' | 'ts' | 'hash'> | null;
      if (!row) return 0;
      if (!existsSync(this.keyFile)) {
        const keys = generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
          publicKeyEncoding: { type: 'spki', format: 'pem' } });
        writePrivateFile(this.keyFile, keys.privateKey);
      }
      const key = createPrivateKey(readFileSync(this.keyFile));
      const publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' });
      const signature = sign(null, checkpointText(row), key).toString('base64');
      this.db.query('INSERT INTO audit_checkpoints VALUES (?, ?, ?, ?, ?)').run(row.id, row.ts, row.hash, publicKey, signature);
      return this.db.query('DELETE FROM audit_events WHERE id <= ?').run(row.id).changes;
    })();
  }

  private signatureValid(checkpoint: AuditCheckpoint) {
    try {
      if (existsSync(this.keyFile)) {
        const expected = createPublicKey(createPrivateKey(readFileSync(this.keyFile))).export({ type: 'spki', format: 'pem' });
        if (expected !== checkpoint.publicKey) return false;
      }
      return verify(null, checkpointText(checkpoint), checkpoint.publicKey, Buffer.from(checkpoint.signature, 'base64'));
    } catch {
      return false;
    }
  }
}
