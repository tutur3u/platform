import { z } from 'zod';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { AddedToNew, type Keep, keepSchema } from './added-since';
import type { MadeOp } from './types';
import { ChangeWriter } from './write';

type Created = Extract<MadeOp, { op: 'create' }>;
const bodySchema = z.strictObject({ keep: keepSchema.optional() });

/**
 * The one way a new entry is taken back, whatever made it. Entries can name each other, so one that nothing else needs goes first, until only
 * those are left that somebody added something to. All of them are named then, also one that was to be kept already.
 */
export function undoCreated(writer: ChangeWriter, created: readonly Created[], keep: Keep = {}, naming: <T>(recordId: string, work: () => T) => T = (_, work) => work()) {
  let left = created.toReversed();
  for (let before = -1; before !== left.length;) {
    before = left.length;
    left = left.filter((op) => naming(op.recordId, () => {
      if (keep[op.recordId] || writer.addedTo(op)) return true;
      writer.undo([op]);
      return false;
    }));
  }
  if (left.some((op) => !keep[op.recordId])) throw new AddedToNew(left.toReversed().flatMap((op) => writer.addedTo(op) ?? []));
  writer.undo(left, keep);
  return left.map(({ recordId }) => recordId);
}

/** The same for entries that were saved without a card. One that is gone already needs nothing. Says which ones stay. The caller owns the transaction. */
export function undoEntries(store: Store, relationships: RelationshipStore, ids: readonly string[], keep: Keep = {}) {
  // The first version is how it was saved. It is only ever deleted together with the record.
  const first = store.db.query('SELECT id, kind FROM record_versions WHERE record_id = ? ORDER BY id LIMIT 1');
  const created = ids.flatMap((recordId): Created[] => {
    if (!store.links.describe(recordId)) return [];
    const version = first.get(recordId) as { id: number; kind: string } | null;
    // Older than the history, so nobody can say what it was at first.
    if (!version || version.kind === 'baseline') throw new LumenError('plan_history_gone', 409);
    return [{ op: 'create', recordId, version: version.id }];
  });
  return undoCreated(new ChangeWriter(store, relationships), created, keep);
}

/** Undo of one entry that was just saved, from a page. */
export function undoEntry(store: Store, relationships: RelationshipStore, id: string, body: unknown) {
  const input = bodySchema.safeParse(body ?? {});
  if (!input.success) throw new LumenError('invalid_request');
  return store.db.transaction(() => ({ kept: undoEntries(store, relationships, [id], input.data.keep).length > 0 })).immediate();
}
