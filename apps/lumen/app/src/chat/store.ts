import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../db/store';
import { forgetChatFacts } from '../facts/sources';
import { LumenError } from '../errors';
import { learningMode, type LearningMode } from '../learning/mode';
import { redactStoredText } from '../secrets/redact';
import { chosenBuiltin, saveBuiltin } from '../studio/chosen';
import { ownVersions, selectedVersions } from '../studio/context';
import type { UsageStore } from '../usage/service';
import { drafts } from './drafts';
import { checkChat } from './observation';
import { forgetRepeatAnswers } from './repeat-answers';
import type { ChatDetail, ChatObservation, ChatScope, ChatThread, ChatTurn } from './types';

const MAX_THREADS = 1_000;
const MAX_TURNS = 300;
const id = z.string().min(1).max(160);
export const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('collections'), ids: z.array(id).min(1).max(100) }),
  z.object({ kind: z.literal('records'), ids: z.array(id).min(1).max(200) }),
]);
const preferences = z.object({
  title: z.string().trim().max(120).optional(),
  pinned: z.boolean().optional(),
  scope: scopeSchema.optional(),
  provider: z.string().max(120).nullable().optional(),
  model: z.string().max(200).nullable().optional(),
});

const THREAD = 'id, title, pinned, scope, provider, model, created_at AS createdAt, updated_at AS updatedAt';
const TURN = `id, question, answer, sources, provider, model, usage, activity, created_at AS createdAt,
  learning_mode != 'off' AS learnOnSend,
  EXISTS (SELECT 1 FROM learning_items WHERE turn_id = chat_turns.id AND status IN ('accepted', 'auto')
    AND kind != 'marker') AS hasLearningReceipt`;

type ThreadRow = Omit<ChatThread, 'scope' | 'pinned'> & { scope: string; pinned: number };
type TurnRow = Omit<ChatTurn, 'sources' | 'usage' | 'activity' | 'learnOnSend' | 'hasLearningReceipt'> & {
  learnOnSend: number; hasLearningReceipt: number; sources: string; activity: string | null; usage: string | null;
};
const threadValue = (row: ThreadRow): ChatThread => ({ ...row, pinned: Boolean(row.pinned), scope: JSON.parse(row.scope) as ChatScope });
const turnValue = (row: TurnRow): ChatTurn => ({
  ...row, learnOnSend: Boolean(row.learnOnSend), hasLearningReceipt: Boolean(row.hasLearningReceipt),
  activity: row.activity ? JSON.parse(row.activity) : undefined, sources: JSON.parse(row.sources),
  usage: row.usage ? JSON.parse(row.usage) : undefined,
});

export class ChatStore {
  private readonly db;

  constructor(private readonly store: Store, private readonly usage: UsageStore) {
    this.db = store.db;
  }

  list(search: string) {
    const needle = search.trim().slice(0, 120);
    const rows = this.db.query(`
      SELECT ${THREAD} FROM chat_threads t
      WHERE (t.pinned = 1 OR EXISTS (SELECT 1 FROM chat_turns WHERE thread_id = t.id AND receipt_for IS NULL))
        AND (? = '' OR instr(lower(t.title), lower(?)) > 0 OR EXISTS (
        SELECT 1 FROM chat_turns c WHERE c.thread_id = t.id AND instr(lower(c.question), lower(?)) > 0
      ))
      ORDER BY pinned DESC, updated_at DESC LIMIT ${MAX_THREADS}`).all(needle, needle, needle) as ThreadRow[];
    return rows.map(threadValue);
  }

  get(id: string): ChatThread {
    const row = this.db.query(`SELECT ${THREAD} FROM chat_threads WHERE id = ?`).get(id) as ThreadRow | null;
    if (!row) {
      const draft = drafts(this.store).get(id);
      if (draft) return draft.thread;
      throw new LumenError('not_found', 404);
    }
    return threadValue(row);
  }

  turns(id: string): ChatTurn[] {
    const rows = this.db.query(`SELECT ${TURN} FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq`).all(id) as TurnRow[];
    const turns = rows.map(turnValue);
    const receipts = this.db.query(`SELECT id, created_at AS createdAt, receipt_for FROM chat_turns
      WHERE thread_id = ? AND receipt_for IS NOT NULL ORDER BY created_at`).all(id) as
      { id: string; createdAt: number; receipt_for: string }[];
    const byId = new Map(turns.map((turn) => [turn.id, turn]));
    for (const { id, createdAt, receipt_for } of receipts) {
      const turn = byId.get(receipt_for);
      if (turn) (turn.priorReceipts ??= []).push({ id, createdAt });
    }
    return turns;
  }

  detail(id: string): ChatDetail {
    return this.db.transaction(() => ({
      thread: this.get(id), turns: this.turns(id), usage: this.usage.thread(id), studio: selectedVersions(this.store, id),
    }))();
  }

  scopeTitles(id: string) {
    return this.db.transaction(() => {
      const { scope } = this.get(id);
      if (scope.kind !== 'records') return [];
      return scope.ids.map((recordId) => {
        const record = this.store.links.describe(recordId);
        return { id: recordId, title: record ? redactStoredText(record.title.slice(0, 160)) : null,
          collectionId: record?.collectionId ?? null };
      });
    })();
  }

  // A second picker can save between the first picker's PUT and its metadata read.
  selection(id: string, revision: string | null) {
    return this.db.transaction(() => {
      const row = drafts(this.store).get(id) ?? this.db.query('SELECT revision FROM studio_chats WHERE thread_id = ?').get(id) as { revision: string } | null;
      if (!row || row.revision !== revision) throw new LumenError('studio_stale', 409);
      return selectedVersions(this.store, id);
    })();
  }

  forSend(id: string, observed: ChatObservation) {
    return this.db.transaction(() => {
      if (drafts(this.store).has(id)) this.checkCapacity();
      const studio = checkChat(this.store, id, observed);
      return { turns: this.turns(id), observed: { ...observed, studio }, erasures: this.store.erasures };
    })();
  }

  /** A bare Chat navigation may reuse this tab's untouched blank, never its selected context. */
  openChat(resume: boolean, last: string | null, blank: string | null) {
    return this.db.transaction(() => {
      if (resume) {
        const previous = this.db.query(`SELECT t.id FROM chat_threads t
          WHERE EXISTS (SELECT 1 FROM chat_turns c WHERE c.thread_id = t.id AND c.receipt_for IS NULL)
          ORDER BY t.id = ? DESC, t.updated_at DESC, t.rowid DESC LIMIT 1`).get(last) as { id: string } | null;
        if (previous) return this.get(previous.id);
      }
      if (blank) {
        const draft = drafts(this.store).get(blank);
        if (draft && !draft.revision) {
          const t = draft.thread;
          if (!t.title && !t.pinned && t.scope.kind === 'all' && !t.provider && !t.model && t.createdAt === t.updatedAt) return t;
        }
      }
      return this.create({});
    }).immediate();
  }

  create(input: unknown) {
    const data = this.validate(input);
    const now = Date.now();
    const thread: ChatThread & { draft: true } = {
      draft: true, id: randomUUID(), title: data.title ?? '', pinned: data.pinned ?? false, scope: data.scope ?? { kind: 'all' },
      provider: data.provider ?? null, model: data.model ?? null, createdAt: now, updatedAt: now,
    };
    const pending = drafts(this.store);
    // Bound abandoned drafts even when the browser disappears without unloading.
    if (pending.size >= MAX_THREADS) pending.delete(pending.keys().next().value!);
    pending.set(thread.id, { thread, revision: '', selected: [] });
    return thread;
  }

  private checkCapacity() {
    const count = this.db.query(`SELECT count(*) AS n FROM chat_threads t
      WHERE EXISTS (SELECT 1 FROM chat_turns WHERE thread_id = t.id AND receipt_for IS NULL)`).get() as { n: number };
    if (count.n >= MAX_THREADS) throw new LumenError('chat_limit', 409);
  }

  private persistDraft(thread: ChatThread) {
    const draft = drafts(this.store).get(thread.id);
    if (!draft) return;
    this.checkCapacity();
    this.db.query(`INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(thread.id, thread.title, Number(thread.pinned), JSON.stringify(thread.scope),
      thread.provider, thread.model, thread.createdAt, thread.updatedAt);
    if (draft.revision) {
      this.db.query('INSERT INTO studio_chats(thread_id, revision) VALUES (?, ?)').run(thread.id, draft.revision);
      for (const entry of ownVersions(this.store, thread.id)) {
        this.db.query('INSERT INTO studio_selections(thread_id, entry_id) VALUES (?, ?)').run(thread.id, entry.id);
      }
      if (chosenBuiltin(this.store, thread.id)) saveBuiltin(this.store, thread.id, draft.builtin);
    }
  }

  update(id: string, input: unknown) {
    const before = this.get(id);
    const data = this.validate(input);
    const after = { ...before, ...data };
    const draft = drafts(this.store).get(id);
    if (draft) {
      if (JSON.stringify(before.scope) !== JSON.stringify(after.scope)) {
        draft.selected = [];
        draft.revision = randomUUID().replaceAll('-', '');
      }
      draft.thread = { ...after, updatedAt: Date.now() };
      return draft.thread;
    }
    this.db.query('UPDATE chat_threads SET title = ?, pinned = ?, scope = ?, provider = ?, model = ?, updated_at = ? WHERE id = ?')
      .run(after.title, Number(after.pinned), JSON.stringify(after.scope), after.provider, after.model, Date.now(), id);
    return this.get(id);
  }

  discardDraft(id: string) {
    drafts(this.store).delete(id);
    return { ok: true };
  }

  remove(id: string) {
    if (drafts(this.store).has(id)) return this.discardDraft(id);
    this.get(id);
    this.db.transaction(() => {
      forgetChatFacts(this.db, id);
      this.db.query('DELETE FROM chat_threads WHERE id = ?').run(id);
      forgetRepeatAnswers(this.store);
    }).immediate();
    return { ok: true };
  }

  learningMode() {
    return learningMode(this.store);
  }

  append(id: string, input: Omit<ChatTurn, 'id' | 'createdAt' | 'priorReceipts' | 'learnOnSend' | 'hasLearningReceipt'>,
    submission?: { observed: ChatObservation; replace?: string; erasures?: string }, submittedMode: LearningMode = this.learningMode()) {
    if (!input.question.trim()) throw new LumenError('invalid_request');
    const detail = this.db.transaction(() => {
      if (submission) checkChat(this.store, id, submission.observed);
      // The answer may repeat a record that was deleted for good while it was written.
      if (submission?.erasures !== undefined && submission.erasures !== this.store.erasures) throw new LumenError('chat_stale', 409);
      const replace = submission?.replace;
      const thread = this.get(id);
      this.persistDraft(thread);
      const question = redactStoredText(input.question);
      const current = this.learningMode();
      let mode = current === 'off' || submittedMode === 'off' ? 'off'
        : current === 'review' || submittedMode === 'review' ? 'review' : 'auto';
      let turnId: string = randomUUID();
      let seq: number;
      let now = Date.now();
      if (replace) {
        const row = this.db.query('SELECT seq, question, created_at AS createdAt FROM chat_turns WHERE thread_id = ? AND id = ? AND receipt_for IS NULL')
          .get(id, replace) as { seq: number; question: string; createdAt: number } | null;
        if (!row) throw new LumenError('not_found', 404);
        seq = row.seq;
        const regenerate = row.question === question;
        if (regenerate) {
          // Regeneration retains the ID for receipts. Advance its revision even on a clock collision.
          now = Math.max(now, row.createdAt + 1);
          turnId = replace;
          mode = 'off';
          // A preview depends on the old answer. Only completed outcomes survive regeneration.
          this.db.query(`DELETE FROM chat_plans WHERE turn_id = ? AND json_extract(state, '$.status') NOT IN ('applied', 'undone')`).run(replace);
        }
        this.truncate(id, regenerate ? seq + 1 : seq, turnId);
      } else {
        const row = this.db.query('SELECT coalesce(max(seq), 0) AS seq FROM chat_turns WHERE thread_id = ?').get(id) as { seq: number };
        seq = row.seq + 1;
        if (seq > MAX_TURNS) throw new LumenError('chat_limit', 409);
      }
      this.db.query(`
        INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, usage, activity, learning_mode, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET answer = excluded.answer, sources = excluded.sources, provider = excluded.provider,
          model = excluded.model, usage = excluded.usage, activity = excluded.activity, learning_mode = excluded.learning_mode,
          created_at = excluded.created_at`).run(
        turnId, id, seq, question, redactStoredText(input.answer),
        JSON.stringify(input.sources.map((source) => ({ ...source, title: redactStoredText(source.title) }))),
        input.provider, redactStoredText(input.model), input.usage ? JSON.stringify(input.usage) : null,
        input.activity ? JSON.stringify(input.activity) : null, mode, now,
      );
      this.db.query('UPDATE chat_threads SET title = ?, provider = ?, model = ?, updated_at = ? WHERE id = ?')
        .run(thread.title || redactStoredText(input.question.slice(0, 72)), input.provider, redactStoredText(input.model), now, id);
      return this.detail(id);
    }).immediate();
    drafts(this.store).delete(id);
    return detail;
  }

  /** Clear replaced messages, keeping applied work addressable by its original turn and item IDs. */
  private truncate(thread: string, from: number, replacement: string) {
    const removed = 'SELECT id FROM chat_turns WHERE thread_id = ? AND seq >= ?';
    forgetChatFacts(this.db, thread, from);
    this.db.query(`UPDATE chat_turns SET receipt_for = ? WHERE thread_id = ? AND receipt_for IN (${removed})`)
      .run(replacement, thread, thread, from);
    this.db.query(`DELETE FROM chat_plans WHERE turn_id IN (${removed}) AND json_extract(state, '$.status') != 'applied'`)
      .run(thread, from);
    this.db.query(`DELETE FROM learning_items WHERE turn_id IN (${removed})
      AND (status NOT IN ('accepted', 'auto') OR kind = 'marker')`).run(thread, from);
    // Active sequences are 1..MAX_TURNS. Reserve a disjoint negative range below all older receipts.
    const { floor } = this.db.query('SELECT min(0, min(seq)) AS floor FROM chat_turns WHERE thread_id = ?')
      .get(thread) as { floor: number };
    this.db.query(`UPDATE chat_turns SET receipt_for = ?, seq = seq + ?, question = '', answer = '', sources = '[]',
      provider = '', model = '', usage = NULL, activity = NULL, learning_mode = 'off'
      WHERE thread_id = ? AND seq >= ? AND (EXISTS (SELECT 1 FROM chat_plans WHERE turn_id = chat_turns.id)
        OR EXISTS (SELECT 1 FROM learning_items WHERE turn_id = chat_turns.id))`)
      .run(replacement, floor - MAX_TURNS - 1, thread, from);
    this.db.query('DELETE FROM chat_turns WHERE thread_id = ? AND seq >= ?').run(thread, from);
  }

  private validate(value: unknown) {
    const input = preferences.safeParse(value);
    if (!input.success) throw new LumenError('invalid_request');
    const data = input.data;
    if (data.title !== undefined) data.title = redactStoredText(data.title);
    if (data.provider) data.provider = redactStoredText(data.provider);
    if (data.model) data.model = redactStoredText(data.model);
    if (data.scope?.kind === 'collections') {
      for (const id of data.scope.ids) this.store.getCollection(id);
    } else if (data.scope?.kind === 'records') {
      for (const id of data.scope.ids) this.store.getRecord(id);
    }
    if (data.scope && data.scope.kind !== 'all') data.scope.ids = [...new Set(data.scope.ids)];
    return data;
  }
}
