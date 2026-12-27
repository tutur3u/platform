import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ChatScope } from '../chat/types';
import { factsAbout } from '../chat-changes/added-since';
import { changeConnects } from '../chat-changes/receipts';
import type { LinkedRecord } from '../db/links';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import { modelSetting, noneErased } from '../generate/chosen-model';
import type { GenerationService } from '../generate/service';
import { isMarked } from '../questions/behind';
import { asWritten } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import {
  type Candidate, type ClarifyPayload, EXTRACT_LIMITS, extractLearning, type FactPayload, type LearningKind,
  type LinkPayload, type Proposal,
} from './extract';
import { modelPrompt, parseModelReply } from './model-extract';
import { forgetLearned } from '../questions/behind';
import { learningMode, type LearningMode, MODE_SETTING } from './mode';

export type { LearningMode } from './mode';
export type LearningStatus = 'proposed' | 'accepted' | 'auto' | 'skipped' | 'undone';

export interface LearningSettings {
  mode: LearningMode;
  /** Whether the user may ask a model to read a question. Each request is explicit. */
  model: boolean;
  /** Where saved facts and new records go. */
  collectionId: string;
}

export interface LearningResult {
  relationships?: string[];
  relationshipRevisions?: { id: string; label: string; updatedAt: number; restored?: boolean }[];
  keptLinks?: string[];
  records?: string[];
  kept?: string[];
  choice?: string;
  existing?: boolean;
  /** Kept by Lumen itself, without asking. It stays known after an undo. */
  auto?: boolean;
}

export interface LearningItem {
  id: string;
  threadId: string;
  turnId: string;
  kind: LearningKind;
  origin: 'local' | 'model';
  status: LearningStatus;
  payload: Proposal['payload'];
  result: LearningResult | null;
  /** Records the item names, as they are now; null for one that was deleted. */
  records: Record<string, LinkedRecord | null>;
  /** A record it needs was deleted, or left the thread's scope. */
  stale: boolean;
  createdAt: number;
}

/** Auto mode acts on a turn only while it is the thread's newest and this recent. */
export const AUTO_WINDOW_MS = 15 * 60_000;
const SETTING = { mode: MODE_SETTING, model: 'learning.model', collection: 'learning.collection' } as const;

type Row = {
  id: string; thread_id: string; turn_id: string; kind: LearningKind | 'marker'; key: string; payload: string;
  origin: 'local' | 'model'; status: LearningStatus; result: string | null; auto_at: number | null; created_at: number;
};

const settingsSchema = z.object({
  mode: z.enum(['off', 'review', 'auto']).optional(),
  model: z.boolean().optional(),
  collectionId: z.string().min(1).max(160).optional(),
});
const acceptSchema = z.object({
  label: z.string().max(200).optional(),
  text: z.string().trim().min(1).max(EXTRACT_LIMITS.fact.max * 4).optional(),
  collectionId: z.string().min(1).max(160).optional(),
  choice: z.string().min(1).max(160).optional(),
});
const extractSchema = z.object({ provider: z.string().min(1).max(120), model: z.string().min(1).max(200), locale: z.enum(['en', 'vi']).optional() });

/**
 * Learning from chat. It is off until the user turns it on; review mode proposes and
 * waits, auto mode also applies clear matches from the newest answer, each one undoable.
 * It reads only what the user wrote, matches only records in the thread's scope, never
 * deletes what the user changed and never calls a model unless the user asks each time.
 */
export class LearningService {
  constructor(
    private readonly store: Store,
    private readonly relationships: RelationshipStore,
    private readonly generation?: GenerationService,
    private readonly now: () => number = Date.now
  ) {}

  private get db() {
    return this.store.db;
  }

  settings(): LearningSettings {
    const collection = this.store.getSetting(SETTING.collection);
    const live = collection && this.store.listCollections().some((item) => item.id === collection);
    return {
      mode: learningMode(this.store),
      model: this.store.getSetting(SETTING.model) === 'true',
      collectionId: live ? collection : 'default-notes',
    };
  }

  saveSettings(input: unknown): LearningSettings {
    const parsed = settingsSchema.safeParse(input);
    if (!parsed.success) throw new LumenError('invalid_request');
    const { mode, model, collectionId } = parsed.data;
    if (collectionId) this.store.getCollection(collectionId);
    if (mode) this.store.setSetting(SETTING.mode, mode === 'off' ? null : mode);
    if (mode === 'off') forgetLearned(this.store);
    if (model !== undefined) this.store.setSetting(SETTING.model, model ? 'true' : null);
    if (collectionId) this.store.setSetting(SETTING.collection, collectionId);
    return this.settings();
  }

  /** Proposals already made for a turn. Reading never scans, applies or calls a model. */
  list(turnId: string): { mode: LearningMode; model: boolean; items: LearningItem[]; modelUsed: boolean } {
    const settings = this.settings();
    const rows = this.db.query('SELECT * FROM learning_items WHERE turn_id = ? ORDER BY created_at, rowid').all(turnId) as Row[];
    const turn = rows[0] ? this.turn(rows[0].thread_id, turnId) : null;
    const scope = turn ? this.scopeIds(turn.scope) : new Set<string>();
    return {
      mode: settings.mode, model: settings.model,
      modelUsed: rows.some((row) => row.kind === 'marker' && row.key === 'model'),
      items: rows.filter((row) => row.kind !== 'marker').map((row) => this.view(row, scope)),
    };
  }

  /**
   * Reads a turn's question once and stores what it proposes; repeating it adds nothing.
   * `apply` is set only for a turn that was just answered: then, in auto mode, clear
   * matches are applied once, while the turn is the thread's newest and recent.
   */
  scan(threadId: string, turnId: string, apply: boolean) {
    const settings = this.settings();
    if (settings.mode === 'off') return this.list(turnId);
    const turn = this.turn(threadId, turnId);
    if (turn.archived || (apply && turn.mode === 'off') || isMarked(this.store, turnId)) return this.list(turnId);
    // A manual or review-only scan cannot be replayed later with automatic writes enabled.
    const auto = apply && turn.mode === 'auto' && settings.mode === 'auto';
    if (turn.mode === 'auto' && !auto) {
      this.db.query("UPDATE chat_turns SET learning_mode = 'review' WHERE id = ?").run(turnId);
    }
    const candidates = this.candidates(turn.scope);
    const proposals = extractLearning(turn.question, candidates, (a, b) => this.relationships.linked(a, b));
    // What the message changed is shown there, with its own Undo.
    this.insert(threadId, turnId, proposals.filter(({ kind, payload }) => kind !== 'link' || !('sourceId' in payload)
      || !changeConnects(this.db, turnId, payload.sourceId, payload.targetId)), 'local');
    if (auto && turn.latest && this.now() - turn.createdAt < AUTO_WINDOW_MS) {
      const rows = this.db.query(`SELECT * FROM learning_items WHERE turn_id = ? AND status = 'proposed' AND origin = 'local'
        AND auto_at IS NULL ORDER BY rowid`).all(turnId) as Row[];
      for (const row of rows) {
        const payload = JSON.parse(row.payload) as Proposal['payload'] & { clear?: boolean };
        this.db.query('UPDATE learning_items SET auto_at = ? WHERE id = ?').run(this.now(), row.id);
        if (!payload.clear || (row.kind !== 'link' && row.kind !== 'fact')) continue;
        try {
          this.apply(row, {}, 'auto');
        } catch {
          // A clear match that no longer applies stays a proposal for the user.
        }
      }
    }
    return this.list(turnId);
  }

  /** One explicit model request per turn, on the user's chosen model, read only for proposals. */
  async extract(threadId: string, turnId: string, input: unknown, signal?: AbortSignal) {
    const settings = this.settings();
    if (settings.mode === 'off' || !settings.model) throw new LumenError('learning_model_off', 403);
    if (!this.generation) throw new LumenError('cannot_answer');
    const parsed = extractSchema.safeParse(input);
    if (!parsed.success) throw new LumenError('invalid_request');
    const kept = noneErased(this.store);
    const turn = this.turn(threadId, turnId);
    if (turn.archived) throw new LumenError('learning_stale', 409);
    if (isMarked(this.store, turnId)) return this.list(turnId);
    if (this.db.query("SELECT 1 FROM learning_items WHERE turn_id = ? AND kind = 'marker' AND key = 'model'").get(turnId)) return this.list(turnId);
    const { provider, model, locale } = parsed.data;
    const prompt = modelPrompt(turn.question, locale ?? 'en');
    const reply = await this.generation.workspaceText({ provider, model, setting: modelSetting(this.store, 'ask'), kept, ...prompt, threadId, operation: 'process', effort: 'low' }, signal);
    signal?.throwIfAborted();
    const current = this.settings();
    const latest = this.turn(threadId, turnId);
    if (current.mode === 'off' || !current.model || latest.archived || JSON.stringify(latest.scope) !== JSON.stringify(turn.scope)) {
      throw new LumenError('learning_stale', 409);
    }
    this.insertMarker(threadId, turnId);
    const candidates = this.candidates(turn.scope);
    this.insert(threadId, turnId, parseModelReply(reply.text, turn.question, candidates, (a, b) => this.relationships.linked(a, b)), 'model');
    return this.list(turnId);
  }

  accept(id: string, input: unknown): LearningItem {
    const parsed = acceptSchema.safeParse(input ?? {});
    if (!parsed.success) throw new LumenError('invalid_request');
    const row = this.row(id);
    if (row.status === 'accepted' || row.status === 'auto') return this.viewOne(row);
    this.apply(row, parsed.data, 'accepted');
    return this.viewOne(this.row(id));
  }

  skip(id: string): LearningItem {
    const row = this.row(id);
    if (row.status === 'proposed') this.setStatus(id, 'skipped', null);
    return this.viewOne(this.row(id));
  }

  /**
   * Takes back what accepting did: relationships it made are removed (restorable), and a
   * record it created is deleted only while nobody has edited or linked it since. A skipped
   * or undone item becomes a proposal again.
   */
  undo(id: string): LearningItem {
    const row = this.row(id);
    if (row.status === 'skipped' || row.status === 'undone') {
      if (this.turn(row.thread_id, row.turn_id).archived) return this.viewOne(row);
      this.setStatus(id, 'proposed', null);
      return this.viewOne(this.row(id));
    }
    if (row.status !== 'accepted' && row.status !== 'auto') return this.viewOne(row);
    const result = (row.result ? JSON.parse(row.result) : {}) as LearningResult;
    this.db.transaction(() => {
      const keptLinks: string[] = [];
      for (const id of result.relationships ?? []) {
        const link = this.relationships.find(id);
        if (link?.status !== 'active') continue;
        const revision = result.relationshipRevisions?.find((entry) => entry.id === id);
        if (!revision || (!revision.restored && (link.origin !== 'learning' || link.originRef !== row.id))
          || link.updatedAt !== revision.updatedAt || link.label !== revision.label) {
          keptLinks.push(id);
          continue;
        }
        this.relationships.remove(id);
      }
      const kept: string[] = [];
      for (const record of result.records ?? []) {
        const state = this.db.query('SELECT created_at, updated_at, deleted FROM records WHERE id = ?').get(record) as
          { created_at: number; updated_at: number; deleted: number } | null;
        if (!state || state.deleted) continue;
        const linked = this.db.query(`SELECT 1 FROM links WHERE target_id = ? OR source_id = ? LIMIT 1`).get(record, record)
          || this.db.query(`SELECT 1 FROM record_relationships WHERE status = 'active' AND (source_id = ? OR target_id = ?) LIMIT 1`).get(record, record);
        // A fact without a field leaves the record itself as it was.
        if (state.updated_at !== state.created_at || linked || factsAbout(this.db, record).length) kept.push(record);
        else this.store.deleteRecord(record);
      }
      if (row.kind === 'clarify') this.resolveMention(row, null);
      this.setStatus(id, 'undone', { ...result, kept, keptLinks });
    })();
    return this.viewOne(this.row(id));
  }

  /** Proposals waiting across threads, newest first, for review mode. */
  review(limit = 100) {
    const rows = this.db.query(`
      SELECT li.*, t.title AS thread_title, c.question AS question, c.created_at AS turn_at FROM learning_items li
      JOIN chat_turns c ON c.id = li.turn_id JOIN chat_threads t ON t.id = li.thread_id
      WHERE li.status = 'proposed' AND li.kind != 'marker' ORDER BY li.created_at DESC, li.rowid DESC LIMIT ?`)
      .all(Math.min(Math.max(limit, 1), 200)) as (Row & { thread_title: string; question: string })[];
    const scopes = new Map<string, Set<string>>();
    return rows.map((row) => {
      const scope = scopes.get(row.thread_id) ?? this.scopeIds(this.turn(row.thread_id, row.turn_id).scope);
      scopes.set(row.thread_id, scope);
      return { ...this.view(row, scope), threadTitle: row.thread_title, question: row.question.slice(0, 200) };
    });
  }

  private apply(row: Row, input: z.infer<typeof acceptSchema>, status: 'accepted' | 'auto') {
    const turn = this.turn(row.thread_id, row.turn_id);
    if (turn.archived) throw new LumenError('learning_stale', 409);
    const scope = this.scopeIds(turn.scope);
    const live = (recordId: string) => scope.has(recordId) && Boolean(this.store.links.describe(recordId));
    const origin = { origin: 'learning' as const, originRef: row.id };
    this.db.transaction(() => {
      const result: LearningResult = { auto: status === 'auto' };
      if (row.kind === 'link') {
        const payload = JSON.parse(row.payload) as LinkPayload;
        if (!live(payload.sourceId) || !live(payload.targetId)) throw new LumenError('learning_stale', 409);
        try {
          const label = input.label ?? payload.label;
          if (status === 'auto' && this.relationships.wasRemoved(payload.sourceId, payload.targetId, label ?? '')) {
            throw new LumenError('learning_stale', 409);
          }
          const made = this.relationships.create({ ...payload, label, ...origin });
          if (made.created) result.relationships = [made.relationship.id];
          else result.existing = true;
        } catch (error) {
          if (!(error instanceof LumenError) || error.code !== 'link_exists') throw error;
          result.existing = true;
        }
      } else if (row.kind === 'fact' || row.kind === 'concept') {
        const payload = JSON.parse(row.payload) as FactPayload | { title: string };
        const text = redactStoredText((input.text ?? ('text' in payload ? payload.text : payload.title)).replace(/\s+/g, ' ').trim());
        const record = this.createRecord(input.collectionId ?? this.settings().collectionId, text, row.kind === 'fact', status === 'auto' ? 'system' : 'user');
        result.records = [record];
        if ('subjects' in payload) {
          result.relationships = payload.subjects.filter(live).flatMap((subject) => {
            const made = this.relationships.create({ sourceId: record, targetId: subject, ...origin });
            return made.created ? [made.relationship.id] : [];
          });
        }
      } else if (row.kind === 'clarify') {
        const payload = JSON.parse(row.payload) as ClarifyPayload;
        const choice = input.choice;
        if (!choice || !payload.options.includes(choice) || !live(choice)) throw new LumenError('invalid_request');
        result.choice = choice;
        result.relationships = payload.with.filter((other) => other !== choice && live(other)).flatMap((other) => {
          try {
            const made = this.relationships.create({ sourceId: choice, targetId: other, label: payload.label, ...origin });
            return made.created ? [made.relationship.id] : [];
          } catch (error) {
            if (error instanceof LumenError && error.code === 'link_exists') return [];
            throw error;
          }
        });
        this.resolveMention(row, choice);
      }
      if (result.relationships?.length) {
        result.relationshipRevisions = result.relationships.map((id) => {
          const { label, updatedAt, origin, originRef } = this.relationships.get(id);
          // A deliberate reactivation keeps its original attribution. Undo only that exact revision.
          const restored = origin !== 'learning' || originRef !== row.id;
          return { id, label, updatedAt, ...(restored ? { restored: true } : {}) };
        });
      }
      this.setStatus(row.id, status, result);
    })();
  }

  /** A fact's record keeps the user's words: a short title, and the whole text in the first long text field. */
  private createRecord(collectionId: string, text: string, fact: boolean, actor: 'user' | 'system'): string {
    const collection = this.store.getCollection(collectionId);
    const [first] = collection.fields;
    if (!first || (first.type !== 'text' && first.type !== 'longtext')) throw new LumenError('invalid_request', 400, 'The collection needs a text first field');
    const data: RecordData = { [first.key]: text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text };
    const body = collection.fields.find((field, index) => index > 0 && field.type === 'longtext');
    if (fact && body) data[body.key] = text;
    // The person's own words, for a record that is new.
    const [created] = asWritten(() => this.store.createRecords(collection.id, [data], actor));
    if (!created) throw new LumenError('internal_error', 500);
    return created.id;
  }

  /** A chosen record becomes the subject of the turn's facts that named it; undo takes it back. */
  private resolveMention(row: Row, choice: string | null) {
    const { mention } = JSON.parse(row.payload) as ClarifyPayload;
    const previous = row.result ? (JSON.parse(row.result) as LearningResult).choice : undefined;
    const facts = this.db.query(`SELECT id, payload FROM learning_items WHERE turn_id = ? AND kind = 'fact' AND status = 'proposed'`)
      .all(row.turn_id) as { id: string; payload: string }[];
    for (const fact of facts) {
      const payload = JSON.parse(fact.payload) as FactPayload;
      if (choice && payload.unresolved.includes(mention)) {
        payload.subjects = [...new Set([...payload.subjects, choice])];
      } else if (!choice && previous && payload.subjects.includes(previous)) {
        payload.subjects = payload.subjects.filter((subject) => subject !== previous);
      } else continue;
      this.db.query('UPDATE learning_items SET payload = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(payload), this.now(), fact.id);
    }
  }

  private insert(threadId: string, turnId: string, proposals: Proposal[], origin: 'local' | 'model') {
    const insert = this.db.query(`INSERT OR IGNORE INTO learning_items
      (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`);
    const time = this.now();
    this.db.transaction(() => {
      for (const proposal of proposals) {
        insert.run(randomUUID(), threadId, turnId, proposal.kind, proposal.key.slice(0, 400),
          JSON.stringify({ ...proposal.payload, clear: proposal.clear }), origin, time, time);
      }
    })();
  }

  private insertMarker(threadId: string, turnId: string) {
    this.db.query(`INSERT OR IGNORE INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at)
      VALUES (?, ?, ?, 'marker', 'model', '{}', 'model', 'accepted', ?, ?)`).run(randomUUID(), threadId, turnId, this.now(), this.now());
  }

  private setStatus(id: string, status: LearningStatus, result: LearningResult | null) {
    this.db.query('UPDATE learning_items SET status = ?, result = ?, updated_at = ? WHERE id = ?')
      .run(status, result ? JSON.stringify(result) : null, this.now(), id);
  }

  private row(id: string): Row {
    const row = this.db.query("SELECT * FROM learning_items WHERE id = ? AND kind != 'marker'").get(id) as Row | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }

  private turn(threadId: string, turnId: string) {
    const row = this.db.query(`
      SELECT c.question, c.created_at, c.learning_mode, json_valid(c.activity) AND json_extract(CASE WHEN json_valid(c.activity) THEN c.activity END, '$.answers') IS NOT NULL AS card, c.receipt_for, t.scope, c.seq = (SELECT max(seq) FROM chat_turns WHERE thread_id = t.id) AS latest
      FROM chat_turns c JOIN chat_threads t ON t.id = c.thread_id WHERE c.id = ? AND t.id = ?`).get(turnId, threadId) as
      { question: string; created_at: number; learning_mode: LearningMode; card: number | null; receipt_for: string | null; scope: string; latest: number } | null;
    if (!row) throw new LumenError('not_found', 404);
    // A quoted reply can contain the assistant's words. Only the user's new text can teach Lumen.
    const ownWords = row.question.replace(/^\s*>[^\n]*(?:\n|$)/gm, '').trim();
    return {
      question: ownWords, createdAt: row.created_at, scope: JSON.parse(row.scope) as ChatScope,
      // A card says that an answer changes no record, so what stands in one is only offered.
      latest: Boolean(row.latest), mode: row.card && row.learning_mode === 'auto' ? 'review' as const : row.learning_mode, archived: row.receipt_for !== null,
    };
  }

  /** Records a thread may read: everything, its collections, or its chosen records. */
  private candidates(scope: ChatScope): Candidate[] {
    const links = this.store.links;
    if (scope.kind === 'records') return scope.ids.flatMap((id) => links.describe(id) ?? []);
    if (scope.kind === 'collections') return scope.ids.flatMap((id) => links.titlesInOrder(id)).slice(0, EXTRACT_LIMITS.candidates);
    return links.titles('', undefined, EXTRACT_LIMITS.candidates);
  }

  private scopeIds(scope: ChatScope) {
    return new Set(this.candidates(scope).map((candidate) => candidate.id));
  }

  private viewOne(row: Row) {
    return this.view(row, this.scopeIds(this.turn(row.thread_id, row.turn_id).scope));
  }

  private view(row: Row, scope: Set<string>): LearningItem {
    const payload = JSON.parse(row.payload) as Proposal['payload'] & { clear?: boolean };
    const result = row.result ? (JSON.parse(row.result) as LearningResult) : null;
    const ids = new Set<string>([...(result?.records ?? []), ...(result?.choice ? [result.choice] : [])]);
    const required: string[] = [];
    if ('sourceId' in payload) required.push(payload.sourceId, payload.targetId);
    if ('subjects' in payload) payload.subjects.forEach((id) => ids.add(id));
    if ('options' in payload) [...payload.options, ...payload.with].forEach((id) => ids.add(id));
    required.forEach((id) => ids.add(id));
    const records: Record<string, LinkedRecord | null> = {};
    for (const id of ids) records[id] = this.store.links.describe(id);
    const inScope = (id: string) => scope.has(id) && records[id] !== null;
    const stale = row.status === 'proposed' && (required.some((id) => !inScope(id))
      || ('options' in payload && !payload.options.some(inScope)));
    const { clear: _clear, ...rest } = payload;
    return {
      id: row.id, threadId: row.thread_id, turnId: row.turn_id, kind: row.kind as LearningKind, origin: row.origin,
      status: row.status, payload: rest as Proposal['payload'], result, records, stale, createdAt: row.created_at,
    };
  }
}
