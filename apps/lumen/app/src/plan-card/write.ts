import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { MadeOp } from '../chat-changes/types';
import type { Keep } from '../chat-changes/added-since';
import { undoCreated } from '../chat-changes/undo-created';
import { ChangeWriter } from '../chat-changes/write';
import { LumenError } from '../errors';
import { asFields } from './check';
import { NEW, type PlanMade, type PlanStep, type RecordRef } from './types';

/**
 * Writes the steps of a plan and takes them back, each as one whole: the caller owns the transaction, so a plan is never
 * half done. Every step goes the same way as a single change from a chat, and so as an edit in the app.
 */
export class PlanWriter {
  private readonly writer: ChangeWriter;
  constructor(store: Store, private readonly relationships: RelationshipStore) { this.writer = new ChangeWriter(store, relationships); }

  apply(steps: readonly PlanStep[], planId: string, turnId: string): PlanMade {
    const made: MadeOp[] = [];
    const ended: PlanMade['ended'] = [];
    const created = new Map<string, string>();
    const idOf = (ref: RecordRef) => {
      const id = ref.startsWith(NEW) ? created.get(ref.slice(NEW.length)) : ref;
      if (!id) throw new LumenError('learning_stale', 409);
      return id;
    };
    for (const step of steps) {
      if (step.do !== 'add') continue;
      const { made: own } = this.writer.apply([{ op: 'create', collectionId: step.collectionId, data: step.data }], planId, turnId);
      for (const op of own) if (op.op === 'create') created.set(step.id, op.recordId);
      made.push(...own);
    }
    // One record is one edit, so that its fields are checked together and its history has one entry.
    for (const [recordId, edits] of Map.groupBy(steps.filter((step) => step.do === 'edit'), (step) => step.recordId)) {
      made.push(...this.writer.apply([{ op: 'set', recordId, fields: asFields(edits) }], planId, turnId).made);
    }
    // An old connection goes before a new one comes, so that one between the same two with another word is no obstacle.
    for (const step of steps) if (step.do === 'disconnect') ended.push({ id: step.connection, updatedAt: this.relationships.remove(step.connection, step.updatedAt).updatedAt });
    for (const step of steps) if (step.do === 'connect') made.push(...this.writer.apply([{ op: 'link', sourceId: idOf(step.from), targetId: idOf(step.to), label: step.label }], planId, turnId).made);
    return { made, ended };
  }

  /** Puts all of it back, or throws and says which record or connection is another one now. The caller's transaction takes back the rest. */
  undo({ made, ended }: PlanMade, keep: Keep = {}) {
    const links = made.filter((op) => op.op === 'link');
    const edits = made.filter((op) => op.op === 'set');
    const created = made.filter((op) => op.op === 'create');
    this.writer.undo(links);
    for (const { id, updatedAt } of ended) {
      const link = this.relationships.find(id);
      if (link?.status !== 'removed' || link.updatedAt !== updatedAt) throw new LumenError('chat_change_changed', 409);
      this.relationships.restore(id);
    }
    for (const op of edits.toReversed()) this.naming(op.recordId, () => this.writer.undo([op]));
    undoCreated(this.writer, created, keep, (recordId, work) => this.naming(recordId, work));
  }

  private naming<T>(recordId: string, work: () => T): T {
    try { return work(); } catch (error) {
      throw error instanceof LumenError && error.code === 'chat_change_changed' ? new PlanChanged(recordId) : error;
    }
  }
}

/** Undo found a record that was changed since, and names it. */
export class PlanChanged extends LumenError {
  constructor(readonly recordId: string) { super('chat_change_changed', 409); }
}
