import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { openCards } from '../chat-asks/open';
import type { Store } from '../db/store';
import { forgetChatFacts } from '../facts/sources';
import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import type { Locale } from '../generate/types';
import { learningMode, type LearningMode } from '../learning/mode';
import { readShares } from '../mind/read-share';
import { markOffered, noteAsked, wasOffered } from '../questions/behind';
import { redactStoredText } from '../secrets/redact';
import { chosenBuiltin, saveBuiltin } from '../studio/chosen';
import { ownVersions, selectedVersions } from '../studio/context';
import type { UsageStore } from '../usage/service';
import { pageUsed } from '../chat-page/note';
import { archiveChat, archivedChats, forgetArchived } from './archived';
import type { PageRef } from '../chat-page/types';
import { endTags, forgetGoneTags, tagsAgain, tagsUsed } from '../chat-tags/note';
import type { SentTag } from '../chat-tags/sent';
import { copyChat, originOf } from './copy';
import { drafts } from './drafts';
import { keepAnswer } from './kept';
import { recalledNames } from './given';
import { leftOutNames } from './left-out';
import { checkChat } from './observation';
import { chooseLinked, endLinked, forgetLinked, linkedChoices, linkedOf, linkedYes } from './linked-choice';
import { type Kin, kinOf, passOn, passOnChats, withKin } from './kin';
import { type DayCount, newTitle, type ShownModel } from './new-title';
import { forgetRepeatAnswers } from './repeat-answers';
import { readActivity, shownSchema, withShown } from './shown';
import { LINKED_BY_DEFAULT } from './scope-links';
import { titleFrom } from './title';
import type { ChatActivity, ChatDetail, ChatObservation, ChatScope, ChatThread, ChatTurn, SentAlong } from './types';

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
  archived: z.boolean().optional(),
  scope: scopeSchema.optional(),
  linked: z.boolean().optional(),
  provider: z.string().max(120).nullable().optional(),
  model: z.string().max(200).nullable().optional(),
});

const THREAD = 'id, title, pinned, scope, provider, model, created_at AS createdAt, updated_at AS updatedAt';
const TURN = `id, question, answer, sources, provider, model, usage, activity, created_at AS createdAt,
  learning_mode != 'off' AS learnOnSend,
  EXISTS (SELECT 1 FROM learning_items WHERE turn_id = chat_turns.id AND status IN ('accepted', 'auto')
    AND kind != 'marker') AS hasLearningReceipt`;

type ThreadRow = Omit<ChatThread, 'scope' | 'pinned' | 'archived'> & { scope: string; pinned: number };
type TurnRow = Omit<ChatTurn, 'sources' | 'usage' | 'activity' | 'learnOnSend' | 'hasLearningReceipt'> & {
  learnOnSend: number; hasLearningReceipt: number; sources: string; activity: string | null; usage: string | null;
};
/** Only a chat that is limited to datasets has a choice about what these link to. */
const withLinked = <T extends ChatThread>({ linked: _, ...thread }: T, linked: boolean) => ({ ...thread, ...(thread.scope.kind === 'collections' ? { linked } : {}) }) as T;
const threadValue = (row: ThreadRow, archived: Map<string, number>, linked: ReturnType<typeof linkedChoices>): ChatThread => {
  const scope = JSON.parse(row.scope) as ChatScope;
  return withLinked({ ...row, pinned: Boolean(row.pinned), scope, ...(archived.get(row.id) === row.updatedAt && { archived: true }) }, linked(row.id, scope));
};
const turnValue = ({ activity, ...row }: TurnRow): ChatTurn => ({
  ...row, learnOnSend: Boolean(row.learnOnSend), hasLearningReceipt: Boolean(row.hasLearningReceipt),
  ...readActivity(activity), sources: JSON.parse(row.sources),
  usage: row.usage ? JSON.parse(row.usage) : undefined,
});

/** A change of nothing but the name or the pin. It can be made at any time, also while an answer is written. */
export const onlyNamed = (input: unknown) => Object.keys(Object(input)).every((key) => key === 'title' || key === 'pinned');

/** What was sent with each question is for the next request only. */
function forPage(stored: ChatTurn, open: ReadonlySet<string>): ChatTurn {
  // Its options can name what this chat may not read or what was deleted, so nobody answers with them any more. The answer still says what was asked.
  const { ask: _ask, ...rest } = stored.activity ?? {} as ChatActivity;
  const turn = stored.activity?.ask && !open.has(stored.id) ? { ...stored, activity: rest } : stored;
  if (!turn.activity?.given && !turn.activity?.held && !turn.activity?.recalled) return turn;
  const { given: _, held: __, recalled, ...activity } = turn.activity;
  const { records: _records, about: _about, saved: _saved, ...shown } = recalled ?? {};
  return { ...turn, activity: recalled ? { ...activity, recalled: shown } : activity };
}

export class ChatStore {
  private readonly db;

  constructor(private readonly store: Store, private readonly usage: UsageStore, paused = false) {
    this.db = store.db;
    if (paused) return;
    // An older Lumen deletes a chat without knowing of its choice.
    forgetLinked(store);
    forgetGoneTags(store);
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
    const archived = archivedChats(this.store), linked = linkedChoices(this.store);
    return rows.map((row) => threadValue(row, archived, linked));
  }

  get(id: string): ChatThread {
    const row = this.db.query(`SELECT ${THREAD} FROM chat_threads WHERE id = ?`).get(id) as ThreadRow | null;
    if (!row) {
      const draft = drafts(this.store).get(id);
      if (draft) return draft.thread;
      throw new LumenError('not_found', 404);
    }
    return threadValue(row, archivedChats(this.store), linkedChoices(this.store));
  }

  turns(id: string): ChatTurn[] {
    // One that was deleted meanwhile has no turns, and no limits.
    const scope = this.exists(id) ? this.get(id).scope : undefined;
    const rows = this.db.query(`SELECT ${TURN} FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq`).all(id) as TurnRow[];
    const turns = rows.map(turnValue).map((turn): ChatTurn => ({ ...turn, leftOut: leftOutNames(this.store, turn.activity?.leftOut), page: pageUsed(this.store, turn.activity?.page), tags: tagsUsed(this.store, turn.activity, scope),
      olderChats: recalledNames(this.store, turn.activity?.recalled) }));
    const shares = readShares(this.store, turns.flatMap(({ sources }) => sources.map(({ id }) => id)));
    if (shares.size) for (const turn of turns) {
      const cut = turn.sources.flatMap(({ id, title, collectionId }) => shares.has(id) ? [{ id, title, collectionId, share: shares.get(id)! }] : []);
      if (cut.length) turn.cut = cut;
    }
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

  /** Whether it is stored. A draft is not. */
  readonly exists = (id: string) => Boolean(this.db.query('SELECT 1 FROM chat_threads WHERE id = ?').get(id));

  detail(id: string): ChatDetail {
    return this.db.transaction(() => {
      const turns = this.turns(id);
      const thread = this.get(id);
      const open = openCards(this.store, thread.scope, thread.linked === true, turns);
      const origin = originOf(this.store, turns);
      return {
        thread, turns: turns.map((turn) => forPage(turn, open)).map((turn) => turn.id === origin?.turn ? { ...turn, origin: { chat: origin.chat } } : turn),
        usage: this.usage.thread(id), studio: selectedVersions(this.store, id),
        ...(drafts(this.store).has(id) ? { run: this.store.run } : {}),
      };
    })();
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
      // Included in another window: this one still says that they stay out, so the person sees it first.
      const linked = linkedYes(this.store, id);
      if (observed.scope.kind === 'collections' && linked !== null && !observed.linked) throw new LumenError('chat_stale', 409);
      const turns = this.turns(id);
      return { turns, cards: openCards(this.store, observed.scope, linked !== null, turns), observed: { ...observed, studio }, linked, erasures: this.store.erasures };
    })();
  }

  /** The turns once more when the question is at its turn. It can have waited, and none that was deleted meanwhile, or rests on something deleted for good, may go along. `card` is the message whose card it answers. */
  afterWait(id: string, observed: ChatObservation, erasures: string, card?: string) {
    return this.db.transaction(() => {
      if (this.store.erasures !== erasures) throw new LumenError('record_erased', 409);
      checkChat(this.store, id, observed);
      const turns = this.turns(id);
      if (card && !openCards(this.store, observed.scope, linkedOf(this.store, id), turns).has(card)) throw new LumenError('chat_ask_closed', 409);
      return turns;
    })();
  }

  /** A bare Chat navigation may reuse this tab's untouched blank, never its selected context. */
  openChat(resume: boolean, last: string | null, blank: string | null) {
    return this.db.transaction(() => {
      if (resume) {
        const previous = this.db.query(`SELECT t.id FROM chat_threads t
          WHERE EXISTS (SELECT 1 FROM chat_turns c WHERE c.thread_id = t.id AND c.receipt_for IS NULL)
            AND t.id NOT IN (SELECT value FROM json_each(?))
          ORDER BY t.id = ? DESC, t.updated_at DESC, t.rowid DESC LIMIT 1`).get(JSON.stringify(this.archivedNow()), last) as { id: string } | null;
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
    const thread: ChatThread & { draft: true } = withLinked({
      draft: true, id: randomUUID(), title: data.title ?? '', pinned: data.pinned ?? false, scope: data.scope ?? { kind: 'all' },
      provider: data.provider ?? null, model: data.model ?? null, createdAt: now, updatedAt: now,
    }, LINKED_BY_DEFAULT);
    const pending = drafts(this.store);
    // Bound abandoned drafts even when the browser disappears without unloading.
    if (pending.size >= MAX_THREADS) pending.delete(pending.keys().next().value!);
    pending.set(thread.id, { thread, revision: '', selected: [] });
    return thread;
  }

  /** A new chat with everything up to this message, which has to be the one that was seen. */
  copy(id: string, last: Pick<ChatTurn, 'id' | 'createdAt'>) {
    return this.db.transaction(() => {
      this.checkCapacity();
      return this.get(copyChat(this.store, this.get(id), last));
    }).immediate();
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
    if (thread.linked !== undefined && thread.linked !== LINKED_BY_DEFAULT) chooseLinked(this.store, thread.id, thread.scope, thread.linked);
  }

  update(id: string, input: unknown) {
    const before = this.get(id);
    const { archived, linked, ...data } = this.validate(input);
    const moved = data.scope !== undefined && JSON.stringify(before.scope) !== JSON.stringify(data.scope);
    // The person agreed to what these datasets link to, not to what others do.
    if (linked !== undefined && (moved || before.scope.kind !== 'collections')) throw new LumenError('invalid_request');
    const after = withLinked({ ...before, ...data }, moved ? LINKED_BY_DEFAULT : linked ?? before.linked ?? LINKED_BY_DEFAULT);
    if (moved || linked === false) endLinked(this.store, id);
    const draft = drafts(this.store).get(id);
    if (draft) {
      if (moved) {
        draft.selected = [];
        draft.revision = randomUUID().replaceAll('-', '');
      }
      draft.thread = { ...after, updatedAt: Date.now() };
      return draft.thread;
    }
    // A name or a pin is no use of the chat, so it keeps its place among the others. So does one that is archived.
    const used = data.scope !== undefined || linked !== undefined || data.provider !== undefined || data.model !== undefined;
    const at = used ? Date.now() : before.updatedAt;
    const away = archived ?? before.archived ?? false;
    return this.db.transaction(() => {
      this.db.query('UPDATE chat_threads SET title = ?, pinned = ?, scope = ?, provider = ?, model = ?, updated_at = ? WHERE id = ?')
        .run(after.title, Number(after.pinned), JSON.stringify(after.scope), after.provider, after.model, at, id);
      // Only words written in it bring it back, not another model or other records.
      if (away || before.archived) archiveChat(this.store, id, away ? at : undefined);
      if (moved) endTags(this.store, id, after.scope);
      if (moved || linked !== undefined) chooseLinked(this.store, id, after.scope, moved ? undefined : linked);
      return this.get(id);
    }).immediate();
  }

  /** The archived ones that were not used since. */
  private archivedNow() {
    const archived = archivedChats(this.store);
    const rows = this.db.query('SELECT id, updated_at AS at FROM chat_threads WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify([...archived.keys()])) as { id: string; at: number }[];
    return rows.filter(({ id, at }) => archived.get(id) === at).map(({ id }) => id);
  }

  newTitle(generation: GenerationService, id: string, shown: ShownModel, locale: Locale, signal?: AbortSignal, day?: DayCount) {
    return newTitle(this.store, this, generation, id, shown, locale, signal, day);
  }

  /** Remembers what somebody opened or closed in an answer. It is no change to the chat, so its time stays. */
  show(id: string, turn: string, input: unknown) {
    const choice = shownSchema.safeParse(input);
    if (!choice.success) throw new LumenError('invalid_request');
    this.db.transaction(() => {
      const row = this.db.query('SELECT activity FROM chat_turns WHERE id = ? AND thread_id = ? AND receipt_for IS NULL').get(turn, id) as { activity: string | null } | null;
      if (!row) throw new LumenError('not_found', 404);
      this.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(withShown(row.activity, choice.data), turn);
    }).immediate();
    return { ok: true };
  }

  discardDraft(id: string) {
    drafts(this.store).delete(id);
    return { ok: true };
  }

  remove(id: string) {
    if (drafts(this.store).has(id)) return this.discardDraft(id);
    this.get(id);
    this.db.transaction(() => {
      const settle = passOnChats(this.db, [id]);
      forgetChatFacts(this.db, id);
      this.db.query('DELETE FROM chat_threads WHERE id = ?').run(id);
      settle();
      forgetRepeatAnswers(this.store);
      forgetArchived(this.store);
      forgetLinked(this.store);
    }).immediate();
    return { ok: true };
  }

  learningMode() {
    return learningMode(this.store);
  }

  /** Changes whenever a record is deleted for good. */
  erasures = () => this.store.erasures;

  /** What was tagged for a question that is asked again. */
  tagsAgain = (...again: [sent: SentTag[] | undefined, question: string, turn: ChatTurn | undefined, scope: ChatScope]) => tagsAgain(this.store, ...again);

  /** Read when a page asks, so what was deleted since has no name in it. Of tags only the ids: the page asks for their names. */
  sentAlong(page: PageRef | undefined, tagged = false, tags?: readonly SentTag[], time?: number): SentAlong {
    const chosen = tags && { tags: [...tags] };
    if (page?.kind === 'files') return { files: pageUsed(this.store, { kind: 'files', records: page.ids, total: page.ids.length, time }), ...chosen };
    if (!tagged) return { ...chosen };
    const ids = page?.kind === 'selected' ? page.ids : page?.kind === 'record' ? [page.id] : [];
    return { tags: [...ids.map((id) => ({ type: 'record' as const, id })), ...tags ?? []] };
  }

  append(id: string, input: Omit<ChatTurn, 'id' | 'createdAt' | 'priorReceipts' | 'learnOnSend' | 'hasLearningReceipt'>,
    submission?: { observed?: ChatObservation; replace?: string; erasures?: string }, submittedMode: LearningMode = this.learningMode()) {
    if (!input.question.trim()) throw new LumenError('invalid_request');
    const detail = this.db.transaction(() => {
      if (submission?.observed) checkChat(this.store, id, submission.observed);
      // The answer may repeat a record that was deleted for good while it was written.
      if (submission?.erasures !== undefined && submission.erasures !== this.store.erasures) throw new LumenError('chat_stale', 409);
      const replace = submission?.replace;
      const thread = this.get(id);
      this.persistDraft(thread);
      const question = redactStoredText(input.question);
      const current = this.learningMode();
      // A question Lumen offered is in its own words, so nothing in it is a claim of the person.
      const offered = wasOffered(this.store, question);
      let mode: LearningMode = offered || current === 'off' || submittedMode === 'off' ? 'off'
        : current === 'review' || submittedMode === 'review' ? 'review' : 'auto';
      let turnId: string = randomUUID();
      let seq: number;
      let now = Date.now();
      let kin: Kin | undefined;
      let settle = () => {};
      if (replace) {
        const row = this.db.query('SELECT seq, question, activity, created_at AS createdAt FROM chat_turns WHERE thread_id = ? AND id = ? AND receipt_for IS NULL')
          .get(id, replace) as { seq: number; question: string; activity: string | null; createdAt: number } | null;
        if (!row) throw new LumenError('not_found', 404);
        seq = row.seq;
        const regenerate = row.question === question;
        settle = passOn(this.db, (this.db.query('SELECT id FROM chat_turns WHERE thread_id = ? AND seq >= ?').all(id, seq) as { id: string }[]).map((turn) => turn.id), [], regenerate ? [] : [replace]);
        if (regenerate) {
          // Regeneration retains the ID for receipts. Advance its revision even on a clock collision.
          now = Math.max(now, row.createdAt + 1);
          turnId = replace;
          kin = kinOf(row.activity);
          mode = 'off';
          // A preview depends on the old answer. Only completed outcomes survive regeneration.
          this.db.query(`DELETE FROM chat_plans WHERE turn_id = ? AND json_extract(state, '$.status') NOT IN ('applied', 'undone')`).run(replace);
        } else {
          // The new words can still be those that a card was made from. So the message stays one of the same family, with the
          // chats that were started from this one and those that will be. What only the old message led to is passed on to them.
          kin = { root: kinOf(row.activity)?.root ?? replace };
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
        withKin(input.activity, kin), mode, now,
      );
      if (offered) markOffered(this.store, id, turnId, now);
      // Asking the same again says nothing new.
      if (offered && !replace) noteAsked(this.store, question);
      settle();
      this.db.query('UPDATE chat_threads SET title = ?, provider = ?, model = ?, updated_at = ? WHERE id = ?')
        .run(thread.title || titleFrom(input.question), input.provider, redactStoredText(input.model), now, id);
      // Back in the list, also when it was last used in this same millisecond.
      if (thread.archived) archiveChat(this.store, id);
      return this.detail(id);
    }).immediate();
    drafts(this.store).delete(id);
    return detail;
  }

  /** An answer that the desktop app got itself. */
  keepAnswer(id: string, body: unknown) {
    return keepAnswer(this.store, this, id, body);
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
      AND (status NOT IN ('accepted', 'auto') OR (kind = 'marker' AND key NOT LIKE 'change:%' AND key NOT LIKE 'plan:%'))`).run(thread, from);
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
