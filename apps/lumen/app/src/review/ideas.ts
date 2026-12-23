import { randomUUID } from 'node:crypto';
import type { Store } from '../db/store';
import type { Confidence, Kind } from './types';

/**
 * Suggestions are kept in `mind_ideas`, one row per pair. The id carries what kind it is, how
 * sure the model was and the text of both records it read, so an edited record makes exactly
 * its own suggestions stale. Ideas from before this have a plain id and count as possible links.
 */
export interface Idea {
  id: string;
  kind: Kind;
  confidence: Confidence;
  /** The text each record had. Null for ideas from before this was kept. */
  hashes: [string, string] | null;
  source: string;
  target: string;
  label: string;
  reason: string;
  state: 'open' | 'accepted' | 'skipped';
  createdAt: number;
}

const ID = /^(connect|duplicate|verify)\.(clear|possible)\.([0-9a-f]{16})\.([0-9a-f]{16})\.[0-9a-f]{8}$/;
type Row = { id: string; source_id: string; target_id: string; label: string; reason: string; state: Idea['state']; created_at: number };

function toIdea(row: Row): Idea {
  const [, kind = 'connect', confidence = 'possible', left, right] = ID.exec(row.id) ?? [];
  return {
    id: row.id, kind: kind as Kind, confidence: confidence as Confidence, hashes: left && right ? [left, right] : null,
    source: row.source_id, target: row.target_id, label: row.label, reason: row.reason, state: row.state, createdAt: row.created_at,
  };
}

export class Ideas {
  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}

  open() {
    return (this.store.db.query("SELECT * FROM mind_ideas WHERE state = 'open' ORDER BY created_at DESC, rowid DESC").all() as Row[]).map(toIdea);
  }

  /** The row of a pair, in whichever direction it was read. */
  pair(a: string, b: string) {
    const row = this.store.db.query('SELECT * FROM mind_ideas WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?) ORDER BY state = \'open\' LIMIT 1')
      .get(a, b, b, a) as Row | null;
    return row && toIdea(row);
  }

  /** Replaces whatever was said about this pair before. */
  add(idea: Pick<Idea, 'kind' | 'confidence' | 'source' | 'target' | 'label' | 'reason'> & { hashes: [string, string]; state?: Idea['state'] }) {
    const { db } = this.store;
    const id = [idea.kind, idea.confidence, ...idea.hashes, randomUUID().slice(0, 8)].join('.');
    db.query('DELETE FROM mind_ideas WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)')
      .run(idea.source, idea.target, idea.target, idea.source);
    db.query('INSERT INTO mind_ideas (id, source_id, target_id, label, reason, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, idea.source, idea.target, idea.label, idea.reason, idea.state ?? 'open', this.now());
    return id;
  }

  /** Moves a row on, and says whether it was in the state it had to be in. */
  move(id: string, from: Idea['state'], to: Idea['state']) {
    return this.store.db.query('UPDATE mind_ideas SET state = ? WHERE id = ? AND state = ?').run(to, id, from).changes === 1;
  }

  clear() { this.store.db.query("DELETE FROM mind_ideas WHERE state = 'open'").run(); }

  /** Drops open suggestions about text that is gone, and any words kept about a deleted record. */
  tidy(hash: (id: string) => string | undefined) {
    const { db } = this.store;
    db.query("UPDATE mind_ideas SET reason = '' WHERE reason != '' AND EXISTS (SELECT 1 FROM records r WHERE r.id IN (source_id, target_id) AND r.deleted = 1)").run();
    for (const idea of this.open()) {
      const now = [hash(idea.source), hash(idea.target)];
      if (idea.hashes?.some((then, side) => now[side] !== undefined && now[side] !== then) || !this.store.links.describe(idea.source) || !this.store.links.describe(idea.target)) {
        db.query('DELETE FROM mind_ideas WHERE id = ?').run(idea.id);
      }
    }
  }
}
