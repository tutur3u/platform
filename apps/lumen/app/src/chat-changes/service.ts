import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LinkedYes } from '../chat/linked-choice';
import type { ChatScope, ChatTurn } from '../chat/types';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { localToday } from '../domain/repeat-records';
import { type Field, RECORD_ID, type RecordValue, relationIds, sameValue } from '../domain/fields';
import { LumenError } from '../errors';
import { type AskChoice, type ModelSetting, modelSetting, noneErased } from '../generate/chosen-model';
import type { GenerationService } from '../generate/service';
import type { ReplyFormat } from '../generate/types';
import type { Logger } from '../logs/logger';
import { build } from '../build-info';
import { namesIn } from '../plan-card/context';
import type { ChatPlans } from '../plan-card/service';
import { WANTS_FORMAT } from '../plan-card/wants';
import { organizationLens } from '../profile/lens';
import { redactStoredText } from '../secrets/redact';
import { onlyAbout } from '../chat-tags/note';
import { type Keep, keepSchema } from './added-since';
import { AT_ONCE_SETTING, atOnce } from './at-once';
import { type DailyCost, DailyCostReached } from './daily-cost';
import { isDay } from './days';
import { type GateContext, judge } from './gate';
import { Names } from './names';
import { fillable, parseReading, READER_FORMAT, readerPrompt, type Reading } from './reader';
import { withdrawSame } from './receipts';
import { changeable, existing, opens, type Readable, readableIn } from './records';
import {
  ASKED, type ChangeDone, type ChangeItem, type ChangeNote, type ChangeOp, type ChangePayload, type ChangeResult, CHANGES_SETTING, type ChangeStatus,
  forOne, type OldConnection, type TellDone, type ThreadChanges,
} from './types';
import { scopeOf, type Turn, turnOf } from './turns';
import { asksToDo, claimsChange, datasetNames, endsOffering, fieldNames, isRework, isWorksAt, lower, type Sentence, ownWords, says } from './words';
import { ChangeWriter, receipt } from './write';

/** A message is read soon after its answer or not at all: later, it may no longer be true. */
const WINDOW_MS = 15 * 60_000;
/** Another question goes first. The reading waits for it this often, this long each time. */
const TRIES = 40;
/** A yes is short. In a longer message it is about something else. */
const YES_LENGTH = 80;
/** A short message is always read. In a longer one something must point at a record. */
const SHORT = 160;
/**
 * Where the receipts are: rows that every version of Lumen skips, so that an older one shows nothing it has no words for.
 */
const OURS = "kind = 'marker' AND key LIKE 'change:%'";
/** The same with a plan of several steps, which has a key of its own. */
const ANY = "kind = 'marker' AND (key LIKE 'change:%' OR key LIKE 'plan:%')";
const NOTE = 'change:note';
const CLAIM = 'change:claim';
/** Under a key of the plans, which an earlier version of Lumen has no line for and so skips. */
const LIMIT = 'plan:limit';
/** A card that a button in an answer opened. */
const PRESSED = 'change:ref:';

type Row = { id: string; thread_id: string; turn_id: string; key: string; payload: string; status: ChangeStatus | 'read'; result: string | null; created_at: number; updated_at: number };
type Mark = { note: ChangeNote };

const directSchema = z.strictObject({
  ref: z.uuid(),
  change: z.discriminatedUnion('do', [
    z.strictObject({ do: z.literal('connect'), from: z.string().regex(RECORD_ID), to: z.string().regex(RECORD_ID), label: z.string().trim().max(60).optional() }),
    z.strictObject({ do: z.literal('task'), title: z.string().trim().min(1).max(200), due: z.string().refine(isDay).optional(), about: z.string().regex(RECORD_ID).optional() }),
  ]),
});
/** Which state of a card or connection was on screen when somebody pressed a button on it. */
const shown = z.int().nonnegative();
const allSchema = z.strictObject({ action: z.enum(['apply', 'skip']), items: z.array(z.strictObject({ id: z.uuid(), updatedAt: shown })).min(1).max(20) });
const actSchema = z.strictObject({ updatedAt: shown, choice: z.string().regex(RECORD_ID).or(z.string().regex(/^--\d{2}-\d{2}$/)).optional(), connection: z.strictObject({ id: z.string().max(80), updatedAt: shown }).optional(), keep: keepSchema.optional() });

/** What was so when a message was sent. Reading it for changes comes later, and must not go further than that allows. */
export interface Sent {
  /** Whether every word came from the keyboard. */
  typed: boolean;
  /** The app was in Vietnamese then, where a day comes before its month. */
  dayFirst: boolean;
  /** The chat's yes to linked records. Without it, the one it has when a plan is worked out. */
  linked?: LinkedYes;
  /** When it was sent. "Tomorrow" counts from here, also when it is read after midnight. */
  at: number;
  /** The newest version of any record then. What came later is somebody's own change. */
  version: number;
  /** What Ask was set to. Turning it off since then stops the reading too. */
  setting: ModelSetting;
  kept: () => void;
}
/**
 * Changes to records that come from a chat. Only the words a person typed in the message that was just sent can cause
 * one: never an answer, a record, a file, a page or an earlier message. The chat's own model reads them, the gate
 * compares its proposals with the sentence, and what it lets through becomes a card. It is written when somebody presses
 * Save on that card: no answer and no "yes" in the chat does it. Only where "Do small changes at once" is on, one small
 * change that is certain is saved without a press (at-once.ts). This service writes it, checks everything again before
 * that, and keeps the receipt.
 */
export class ChatChanges {
  private readonly writer: ChangeWriter;
  private readonly reading = new Set<string>();
  /** Messages that were handed over already. */
  private readonly seen = new Set<string>();
  /** One message after the other, so that a later statement always wins. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly stop = new AbortController();
  /** The cost limit of the day, for models in a cloud. */
  daily?: DailyCost;

  constructor(private readonly store: Store, private readonly relationships: RelationshipStore,
    private readonly generation: Pick<GenerationService, 'workspaceText'>, private readonly logger?: Pick<Logger, 'log'>,
    private readonly now: () => number = Date.now, private readonly waitMs = 3_000, private readonly plans?: ChatPlans,
    private readonly tell?: TellDone, private readonly isPrivate = build !== null) {
    this.writer = new ChangeWriter(store, relationships);
  }
  private get db() { return this.store.db; }

  get on() { return this.store.getSetting(CHANGES_SETTING) !== 'false'; }
  /** Off in a release unless it is chosen. */
  get atOnce() { const chosen = this.store.getSetting(AT_ONCE_SETTING); return chosen === null || chosen === undefined ? this.isPrivate : chosen === 'true'; }
  settings() { return { on: this.on, atOnce: this.atOnce }; }
  saveSettings(body: unknown) {
    const input = z.strictObject({ on: z.boolean().optional(), atOnce: z.boolean().optional() }).safeParse(body);
    if (!input.success || (input.data.on === undefined && input.data.atOnce === undefined)) throw new LumenError('invalid_request');
    const { on, atOnce: small } = input.data;
    if (on !== undefined) this.store.setSetting(CHANGES_SETTING, on ? null : 'false');
    if (small !== undefined) this.store.setSetting(AT_ONCE_SETTING, String(small));
    return this.settings();
  }

  close() { this.stop.abort(); }
  /** For tests and for closing: everything that was sent has been read. */
  idle() { return this.queue; }

  /** Called when a message is sent. `chosen` is what the window showed for Ask then, and `linked` the chat's yes to linked records. */
  sending(typed: boolean, chosen?: AskChoice, dayFirst = false, linked?: LinkedYes): Sent {
    const setting = modelSetting(this.store, 'ask');
    const { version } = this.db.query('SELECT coalesce(max(id), 0) AS version FROM record_versions').get() as { version: number };
    return { typed, dayFirst, linked, at: this.now(), version, setting: { ...setting, seen: chosen ?? setting.seen }, kept: noneErased(this.store) };
  }

  /**
   * Called once, when the answer to a message was stored. It never throws and never holds the answer back. A regenerated
   * answer comes from the same message, which was read already, so only what the answer says about itself is looked at.
   */
  answered(threadId: string, turn: Pick<ChatTurn, 'id'> | undefined, sent: Sent, replaced?: string) {
    if (!turn) return;
    try {
      this.claims(threadId, turn.id);
      if (turn.id === replaced || this.seen.has(turn.id) || this.known(turn.id)) return;
      const stored = this.turn(threadId, turn.id);
      const { sentences } = this.message(stored, sent.typed);
      this.seen.add(turn.id);
      if (!this.on || !(this.worthReading(threadId, sentences) || this.plans?.able(stored))) return;
      this.reading.add(turn.id);
      this.queue = this.queue.then(() => this.read(threadId, turn.id, sent)).catch((error: unknown) => this.unread(error))
        .finally(() => { this.reading.delete(turn.id); });
    } catch (error) { this.unread(error); }
  }
  private unread(error: unknown) {
    this.logger?.log('warn', 'app', 'chat_changes', 'A message was not read for changes', { code: error instanceof LumenError ? error.code : 'internal_error' });
  }

  thread(threadId: string): ThreadChanges {
    const rows = this.db.query(`SELECT * FROM learning_items WHERE thread_id = ? AND ${OURS} ORDER BY created_at, rowid`).all(threadId) as Row[];
    const readable = this.readable(this.scope(threadId));
    const notes: Record<string, ChangeNote> = {};
    const items = rows.filter(({ key }) => key !== NOTE && key !== CLAIM).map((row) => this.view(row, readable));
    // One line for a message, and what was said about it goes first.
    for (const { key, turn_id, payload } of rows) if (key === NOTE) notes[turn_id] = (JSON.parse(payload) as Mark).note;
    for (const { turn } of this.db.query('SELECT turn_id AS turn FROM learning_items WHERE thread_id = ? AND key = ?').all(threadId, LIMIT) as { turn: string }[]) notes[turn] ??= 'limit';
    for (const { key, turn_id } of rows) if (key === CLAIM && !notes[turn_id] && !this.didSave(turn_id)) notes[turn_id] = 'claim';
    return { on: this.on, items, plans: this.plans?.thread(threadId) ?? [], notes, reading: [...this.reading].filter((id) => this.inThread(threadId, id)) };
  }

  /** What a button on a card does. It counts only for the card as it was on screen: one that changed since is shown again first. */
  act(threadId: string, id: string, action: string, body: unknown, tell?: TellDone): ChangeItem {
    const input = actSchema.safeParse(body);
    if (!input.success) throw new LumenError('invalid_request');
    const done = this.db.transaction((): ChangeDone | undefined => {
      const row = this.row(threadId, id);
      const { updatedAt, choice, connection } = input.data;
      const from = { apply: ['open', 'skipped'], skip: ['open'], show: ['skipped'], undo: ['accepted'], end: ['accepted'], keep: ['accepted'] }[action];
      if (!from) throw new LumenError('not_found', 404);
      // Done already, here or in another window. A repeated press writes nothing and gets the card as it is.
      if (!from.includes(row.status)) return;
      this.asShown(row, updatedAt);
      if (action === 'apply') return this.apply(row, choice);
      if (action === 'undo') { this.undo(row, input.data.keep); return 'chat.change.undone'; }
      if (action === 'end' || action === 'keep') { this.connection(row, connection, action === 'end'); return action === 'end' ? 'chat.link.ended' : 'chat.link.restored'; }
      this.save(row, action === 'skip' ? 'skipped' : 'open');
      return action === 'skip' ? 'chat.card.away' : 'chat.card.shown';
    }).immediate();
    if (done) tell?.(done, id);
    return this.one(threadId, id);
  }

  /** Save all and Not now for the cards of one message: every one of them, or none and an error. */
  all(threadId: string, turnId: string, body: unknown, tell?: TellDone): ChangeItem[] {
    const input = allSchema.safeParse(body);
    if (!input.success) throw new LumenError('invalid_request');
    const { action, items } = input.data;
    const done: [ChangeDone, string][] = [];
    this.db.transaction(() => {
      for (const { id, updatedAt } of items) {
        const row = this.row(threadId, id);
        if (row.turn_id !== turnId) throw new LumenError('not_found', 404);
        if (row.status !== 'open') continue;
        this.asShown(row, updatedAt);
        if (action === 'apply') done.push([this.apply(row), id]);
        else { this.save(row, 'skipped'); done.push(['chat.card.away', id]); }
      }
    }).immediate();
    // A line for each card, so that the log says which ones.
    for (const [what, id] of done) tell?.(what, id);
    return [...new Set(items.map(({ id }) => id))].map((id) => this.one(threadId, id));
  }
  private asShown(row: Row, updatedAt: number) { if (row.updated_at !== updatedAt) throw new LumenError('learning_stale', 409); }

  /** A button in an answer opens a card like any other. `ref` names the press, so a repeated request makes no second one. */
  direct(threadId: string, turnId: string, body: unknown, tell?: TellDone): ChangeItem {
    const input = directSchema.safeParse(body);
    if (!input.success) throw new LumenError('invalid_request');
    const { ref, change } = input.data;
    let opened = false;
    const id = this.db.transaction(() => {
      const turn = this.turn(threadId, turnId);
      const there = this.db.query("SELECT id FROM learning_items WHERE turn_id = ? AND kind = 'marker' AND key = ?").get(turnId, `${PRESSED}${ref}`) as { id: string } | null;
      if (there) return there.id;
      if (!this.on) throw new LumenError('chat_changes_off', 403);
      if (turn.archived) throw new LumenError('learning_stale', 409);
      let ops: ChangeOp[];
      if (change.do === 'connect') ops = [{ op: 'link', sourceId: change.from, targetId: change.to, label: change.label ?? '' }];
      else {
        const { fields } = this.store.getCollection('default-tasks');
        const title = redactStoredText(change.title.replace(/\s+/g, ' '));
        ops = [{ op: 'create', collectionId: 'default-tasks', data: { [fields[0]!.key]: title, ...(change.due && { due_date: change.due }) } },
          ...(change.about ? [{ op: 'link' as const, sourceId: ASKED, targetId: change.about, label: '' }] : [])];
      }
      const readable = this.readable(turn.scope);
      if (needed(ops).some((id) => !readable.has(id))) throw new LumenError('learning_stale', 409);
      opened = true;
      return this.insert(turn, `${PRESSED}${ref}`, { ops });
    }).immediate();
    if (opened) tell?.('chat.card.opened', id);
    return this.one(threadId, id);
  }

  private async read(threadId: string, turnId: string, sent: Sent) {
    const turn = this.turn(threadId, turnId);
    const { sentences } = this.message(turn, sent.typed);
    const text = sentences.map((sentence) => sentence.text).join(' ');
    let reading: Reading | null = null;
    // What the cost limit kept from being looked for. Whether it was a change at all is known from a reply, or guessed from the words.
    let stopped: 'change' | 'unknown' | undefined;
    let plan: Awaited<ReturnType<ChatChanges['planned']>>;
    try {
      if (this.worthReading(threadId, sentences)) reading = parseReading(await this.ask(threadId, turn, sent, () => readerPrompt(text, this.concerned(text, this.readable(turn.scope))), READER_FORMAT));
      plan = await this.planned(threadId, turn, sent, reading);
    } catch (error) {
      if (!(error instanceof DailyCostReached)) throw error;
      stopped = 'unknown';
    }
    if (plan === 'change' || plan === 'unknown') { stopped = plan; plan = undefined; }
    if (!reading && plan === undefined && !stopped) throw new LumenError('invalid_output', 502);
    const works = typeof plan === 'function' ? plan : undefined;
    const saved = this.db.transaction((): string | undefined => {
      if (this.now() - turn.createdAt > WINDOW_MS || this.known(turnId)) return;
      this.asSent(threadId, turn);
      // A message gives a plan or single cards, never both.
      const kept = works?.();
      if (kept === 'made') return;
      // "None" is also said of a single connection that the plan does not see.
      const { changes, self, there } = reading && (!kept || kept === 'single' || kept === 'same' || reading.changes.length > 1) ? judge(reading, this.context(turn, sent)) : { changes: [], self: false, there: false };
      const ids = changes.map((change, index) => this.insert(turn, `change:n:${index}`, change));
      withdrawSame(this.db, turnId, changes.flatMap(({ ops }) => ops));
      if (changes.length) return kept === 'same' && this.atOnce && reading && changes.length === 1 && this.small(changes[0]!, turn, sent, reading) ? this.saveAtOnce(threadId, ids[0]!) : undefined;
      const agreed = reading?.agrees ? this.agreed(threadId, turn, sentences, text) : undefined;
      const missed = stopped === 'change' || (stopped === 'unknown' && (agreed !== undefined || (!reading && (this.aboutChange(threadId, sentences) || this.agreed(threadId, turn, sentences, text) === 'nothing'))));
      const note = self ? 'self' : there ? 'there' : missed && agreed !== 'waiting' ? 'limit' : agreed ?? (kept === 'refused' ? 'nothing' : undefined);
      if (note === 'limit') this.mark(threadId, turnId, LIMIT, { note });
      else if (note) this.setNote(threadId, turnId, note);
    }).immediate();
    if (saved) this.tell?.('chat.change.saved', saved);
  }

  private small(change: ChangePayload, turn: Turn, sent: Sent, reading: Reading) {
    const collections = this.collections();
    const { sentences } = this.message(turn, sent.typed);
    const field = (id: string, key: string) => collections.get(id)?.fields.find((each) => each.key === key);
    const [records, titles] = [change.ops.flatMap((op) => op.op === 'set' ? [op.recordId] : op.op === 'link' ? [op.sourceId, op.targetId] : []), (id: string) => this.store.links.describe(id)?.title ?? []];
    if (this.movedSince(change, records, sent) || !this.asTagged(change, turn)) return false;
    const parts = change.ops.flatMap((op) => op.op === 'link' ? [] : op.op === 'create' ? Object.keys(op.data).flatMap((key) => field(op.collectionId, key) ?? []) : op.fields.flatMap(({ key }) => field(this.store.getRecord(op.recordId).collectionId, key) ?? []));
    const datasets = change.ops.flatMap((op) => op.op === 'link' ? [] : [op.op === 'create' ? op.collectionId : this.store.getRecord(op.recordId).collectionId]);
    return atOnce(change, { message: turn.question, typed: sent.typed, sentences, reading, record: (id) => this.store.getRecord(id), field, title: (id) => collections.get(id)?.fields[0]?.key,
      titled: (value) => new Names(this.readable(turn.scope).all(), collections).find(value).ids.length > 0, names: namesIn(this.store, records, collections.values()),
      called: [...records.flatMap(titles), ...parts.flatMap(fieldNames), ...datasets.flatMap((id) => collections.has(id) ? datasetNames(collections.get(id)!) : [])] });
  }
  /** What was tagged in the message is the very record that is changed, and nothing else. In doubt somebody looks at the card. */
  private asTagged({ ops: [op, ...more] }: ChangePayload, turn: Turn) {
    const { activity } = this.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(turn.id) as { activity: string | null };
    let known: unknown;
    try { known = JSON.parse(activity ?? 'null'); } catch { return false; }
    return onlyAbout(known, op?.op === 'set' && !more.length ? op.recordId : '');
  }
  /** Somebody changed the record or the connection after the message was sent. What they wrote is newer, so the change waits. */
  private movedSince({ ops }: ChangePayload, records: string[], { at, version }: Sent) {
    if (this.db.query('SELECT 1 FROM record_versions WHERE id > ? AND record_id IN (SELECT value FROM json_each(?)) LIMIT 1').get(version, JSON.stringify(records))) return true;
    return ops.some((op) => op.op === 'link' && this.db.query('SELECT 1 FROM record_relationships WHERE updated_at >= ?1 AND ((source_id = ?2 AND target_id = ?3) OR (source_id = ?3 AND target_id = ?2)) LIMIT 1').get(at, op.sourceId, op.targetId));
  }
  /** The same way as a press on Save, with every check of it. Whatever is wrong, the card simply waits. */
  private saveAtOnce(threadId: string, id: string): string | undefined {
    try {
      return this.db.transaction(() => {
        const row = this.row(threadId, id);
        if (this.apply(row) !== 'chat.change.saved') return undefined;
        const result = { ...JSON.parse(this.row(threadId, id).result!) as ChangeResult, atOnce: true as const };
        this.save(row, 'accepted', result);
        // Nobody pressed anything, so Undo is in the activity as well, also when the chat is gone.
        this.plans?.receipts.save(id, { threadId, turnId: row.turn_id, steps: 1, made: result.made, ended: [] });
        return id;
      })();
    } catch (error) { this.unread(error); return undefined; }
  }

  /** A cloud model may work out a plan. Undefined when there is none to try. A word when the cost limit of the day ended it: whether the message is known to want a change. */
  private async planned(threadId: string, turn: Turn, sent: Sent, reading: Reading | null) {
    if (!this.plans?.able(turn)) return undefined;
    const { changes } = reading ? judge(reading, this.context(turn, sent)) : { changes: [] };
    const single = reading?.changes.length === 1 ? changes[0] ?? null : null;
    let last: ReplyFormat | undefined;
    try {
      return await this.plans.propose(turn, sent, reading, single, (prompt, format, still) => { last = format; return this.ask(threadId, turn, sent, () => prompt, format, still); }, changes.length === 1 ? changes[0] : null);
    } catch (error) {
      // Past the short question it is known that something is wanted, but for a bare yes, which can be meant for anything.
      if (error instanceof DailyCostReached) return reading?.message === 'request' || reading?.changes.length || (last !== WANTS_FORMAT && !reading?.agrees) ? 'change' : 'unknown';
      if (!reading) throw error;
      // What was read for single cards still counts.
      this.unread(error);
      return undefined;
    }
  }

  /** The message can have been replaced or deleted, the chat limited or the switch turned off since it was sent. */
  private asSent(threadId: string, turn: Turn) {
    if (!this.on) throw new LumenError('chat_changes_off', 403);
    const fresh = this.turn(threadId, turn.id);
    if (fresh.archived || fresh.question !== turn.question || JSON.stringify(fresh.scope) !== JSON.stringify(turn.scope)) throw new LumenError('learning_stale', 409);
  }

  /** The chat's own model, in the background. It gives way to a question and then tries again. */
  private async ask(threadId: string, turn: Turn, sent: Sent, prompt: () => { system: string; prompt: string }, format: ReplyFormat, still?: () => void) {
    // Runs again right before the words leave, because another message or the saved key can take minutes.
    const kept = () => { sent.kept(); this.asSent(threadId, turn); still?.(); };
    for (let left = TRIES; ; left -= 1) {
      try {
        kept();
        this.daily?.check(turn.provider, turn.model);
        const { text } = await this.generation.workspaceText({ provider: turn.provider, model: turn.model, ...prompt(), setting: sent.setting, kept, format,
          threadId, operation: 'process', effort: 'low', background: true, asks: true, hold: this.daily?.hold(turn.provider, turn.model) }, this.stop.signal);
        return text;
      } catch (error) {
        if (!(error instanceof LumenError) || error.code !== 'generation_busy' || left <= 1 || this.now() - turn.createdAt > WINDOW_MS) throw error;
        await new Promise((resolve) => setTimeout(resolve, this.waitMs));
        this.stop.signal.throwIfAborted();
      }
    }
  }

  /**
   * A yes in the chat saves nothing. It says where the button is, or that there was none, but only when it can have been
   * meant for that and not for something else the answer asked.
   */
  private agreed(threadId: string, turn: Turn, sentences: Sentence[], text: string): ChangeNote | undefined {
    if (text.length > YES_LENGTH || sentences.some(({ hold }) => hold)) return undefined;
    const previous = this.db.query('SELECT id, answer FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL AND seq < ? ORDER BY seq DESC LIMIT 1')
      .get(threadId, turn.seq) as { id: string; answer: string } | null;
    if (!previous) return undefined;
    const offers = endsOffering(previous.answer);
    if (!offers && /[?？]\s*$/.test(previous.answer)) return undefined;
    if (this.db.query(`SELECT 1 FROM learning_items WHERE turn_id = ? AND ${ANY} AND status = 'open' LIMIT 1`).get(previous.id)) return 'waiting';
    return offers ? 'nothing' : undefined;
  }

  /** Only a press on a button comes here. Everything is checked again, because the card can be old. Says whether records changed. */
  private apply(row: Row, choice?: string): 'chat.change.saved' | 'chat.card.updated' {
    if (!this.on) throw new LumenError('chat_changes_off', 403);
    const turn = this.turn(row.thread_id, row.turn_id);
    if (turn.archived) throw new LumenError('learning_stale', 409);
    const payload = JSON.parse(row.payload) as ChangePayload;
    const readable = this.readable(turn.scope);
    let { ops } = payload;
    if (payload.ask) {
      const { options } = payload.ask;
      if (!choice || !options.includes(choice)) throw new LumenError('invalid_request');
      // What the button said is replaced. Another value since then is refused below.
      ops = ops.map((op): ChangeOp => op.op === 'set' ? { ...op, recordId: choice, fields: forOne(op.fields, payload.ask, choice) }
        : op.op === 'link' ? { ...op, sourceId: op.sourceId === ASKED ? choice : op.sourceId, targetId: op.targetId === ASKED ? choice : op.targetId } : op);
    }
    if (payload.days) {
      const fields = payload.days.options.find(([first]) => first?.after === choice);
      if (!choice || !fields) throw new LumenError('invalid_request');
      ops = ops.map((op): ChangeOp => op.op === 'set' ? { ...op, fields } : op);
    }
    for (const id of needed(ops)) if (!readable.has(id)) throw new LumenError('learning_stale', 409);
    if (this.renamed(ops)) throw new LumenError('learning_stale', 409);
    // Who asked for a task with a button wants one, whatever else has that name.
    const there = row.key.startsWith(PRESSED) ? null : this.added(payload);
    if (there?.ops.some((op) => op.op !== 'set' || op.fields.length)) {
      this.write(row, there);
      this.save(row, 'open');
      return 'chat.card.updated';
    }
    const result: ChangeResult = there ? { made: [], same: true } : this.writer.apply(ops, row.id, row.turn_id);
    ops = (there?.ops ?? ops).map((op) => op.op !== 'set' ? op
      : { ...op, fields: result.same ? op.fields.map((field) => ({ ...field, before: null })) : receipt(op.fields, result.made.flatMap((made) => made.op === 'set' && made.recordId === op.recordId ? made.fields : [])) });
    this.write(row, { ops, ...(payload.reason && { reason: payload.reason }) });
    this.save(row, 'accepted', result);
    return result.made.length ? 'chat.change.saved' : 'chat.card.updated';
  }

  /** A workplace is a name in a field and a connection to the record of that name. One that is called something else now is not what the card says. */
  private renamed(ops: readonly ChangeOp[]) {
    const [value] = ops.flatMap((op) => op.op === 'create' ? op.data.organisation ?? [] : op.op === 'set' ? op.fields.filter(({ key }) => key === 'organisation').map(({ after }) => after) : []);
    return typeof value === 'string' && ops.some((op) => op.op === 'link' && isWorksAt(op.label) && value !== op.targetId && lower(this.store.links.describe(op.targetId)?.title ?? '') !== lower(value));
  }

  /** An entry of this name was added while the card waited. It is not added twice: what it does not say yet is offered for it. */
  private added({ ops: [op, ...links] }: ChangePayload): ChangePayload | null {
    if (op?.op !== 'create') return null;
    const key = this.store.getCollection(op.collectionId).fields[0]!.key;
    const title = String(op.data[key] ?? '');
    const options = this.existing(op.collectionId, title);
    const [first] = options;
    if (!first) return null;
    const said = Object.entries(op.data).filter(([name, value]) => name !== key && value !== null);
    const now = (id: string) => this.store.getRecord(id).data;
    const fields = (id?: string) => said.filter(([name, value]) => !id || !sameValue(now(id)[name], value)).map(([name, after]) => ({ key: name, before: id ? now(id)[name] ?? null : null, after }));
    const linked = (id: string) => links.map((link) => link.op === 'link' && link.sourceId === ASKED ? { ...link, sourceId: id } : link);
    if (options.length === 1 || (!said.length && !links.length)) return { reason: 'there', ops: [{ op: 'set', recordId: first, fields: fields(first) }, ...linked(first)] };
    return { reason: 'there', ops: [...(said.length ? [{ op: 'set' as const, recordId: ASKED, fields: fields() }] : []), ...links],
      ask: { name: title, options, before: Object.fromEntries(options.map((id) => [id, Object.fromEntries(said.map(([name]) => [name, now(id)[name] ?? null]))])) } };
  }

  private undo(row: Row, keep?: Keep) {
    const result = JSON.parse(row.result ?? '{}') as ChangeResult;
    for (const { id, updatedAt } of result.ended ?? []) {
      const link = this.relationships.find(id);
      if (link?.status !== 'removed' || link.updatedAt !== updatedAt) throw new LumenError('chat_change_changed', 409);
      this.relationships.restore(id);
    }
    this.writer.undo(result.made, keep);
    this.save(row, 'undone', { ...result, ended: undefined, ...(keep && { kept: Object.keys(keep) }) });
    if (this.plans?.receipts.find(row.id)) this.plans.receipts.undone(row.id);
  }

  /** Ends an older connection that the change speaks against, such as the one to a former employer, or brings it back. */
  private connection(row: Row, shown: { id: string; updatedAt: number } | undefined, end: boolean) {
    const result = JSON.parse(row.result ?? '{}') as ChangeResult;
    const old = this.old(JSON.parse(row.payload) as ChangePayload, result).find((item) => item.id === shown?.id);
    // Its name or its two sides can have been changed elsewhere, which leaves the card itself as it was.
    if (!old || old.updatedAt !== shown?.updatedAt || old.ended === end) throw new LumenError('learning_stale', 409);
    if (end) {
      if (!this.on) throw new LumenError('chat_changes_off', 403);
      const { updatedAt } = this.relationships.remove(old.id, old.updatedAt);
      result.ended = [...(result.ended ?? []), { id: old.id, updatedAt }];
    } else {
      this.relationships.restore(old.id);
      result.ended = (result.ended ?? []).filter((item) => item.id !== old.id);
    }
    this.save(row, 'accepted', result);
  }

  private old({ ops }: ChangePayload, result: ChangeResult | null): OldConnection[] {
    const set = ops.find((op) => op.op === 'set');
    if (!set || set.recordId === ASKED || !ops.some((op) => op.op === 'link' && isWorksAt(op.label)) && !set.fields.some(({ key }) => key === 'organisation')) return [];
    const now = ops.find((op) => op.op === 'link')?.targetId;
    const active = this.relationships.forRecord(set.recordId).filter((link) => link.direction === 'out' && isWorksAt(link.label) && link.record.id !== now)
      .map(({ id, updatedAt, label, record }): OldConnection => ({ id, updatedAt, label, record, ended: false }));
    const ended = (result?.ended ?? []).flatMap(({ id }) => {
      const link = this.relationships.find(id);
      const record = link && this.store.links.describe(link.targetId);
      return link?.status === 'removed' && record ? [{ id, updatedAt: link.updatedAt, label: link.label, record, ended: true }] : [];
    });
    return [...active, ...ended];
  }

  /** Reasons to spend a request. None looks for a way to say something: that is for the model. */
  private worthReading(threadId: string, sentences: Sentence[]) {
    if (!sentences.length) return false;
    const collections = this.collections();
    const text = sentences.map((sentence) => sentence.text).join(' ');
    // "Can you add a task" is a question in form only. Its dataset stands in it.
    const statements = sentences.filter(({ text: words, hold }) => hold !== 'question' || [...collections.values()].some((collection) => datasetNames(collection).slice(1).some((name) => says(words, name))));
    if (!statements.length) return false;
    if (text.length <= SHORT) return true;
    return this.pointsAt(threadId, statements, collections);
  }
  /** Guessed from the words, for one line in the chat and nothing else: the message states something about a record or asks to have it changed. */
  private aboutChange(threadId: string, sentences: Sentence[]) {
    const told = sentences.filter(({ text, hold }) => !isRework(text) && (hold !== 'question' || asksToDo(text)));
    return told.length > 0 && this.pointsAt(threadId, told, this.collections());
  }
  private pointsAt(threadId: string, sentences: Sentence[], collections: ReturnType<ChatChanges['collections']>) {
    const said = sentences.map((sentence) => sentence.text).join(' ');
    if (/[@\d]/.test(said)) return true;
    if ([...collections.values()].some((collection) => [...datasetNames(collection), ...fillable(collection).flatMap(fieldNames)].some((name) => says(said, name)))) return true;
    // A name in the middle of a sentence, whether Lumen has it already or not.
    if (/[\p{Ll}\p{N},]\s+\p{Lu}\p{L}/u.test(said)) return true;
    return new Names(this.readable(this.scope(threadId)).all(), collections).within(said).length > 0;
  }

  /**
   * The datasets whose fields the model may choose from: those of the records named, those named themselves, then people and
   * tasks. A dataset that is not part of this chat is never among them, not even by its name.
   */
  private concerned(text: string, readable: Readable) {
    const collections = this.collections(readable.datasets);
    const named = new Names(readable.all(), collections).within(text).map((record) => record.collectionId);
    const called = [...collections.values()].filter((collection) => datasetNames(collection).some((name) => says(text, name))).map(({ id }) => id);
    const always = [...collections.values()].filter(({ kind }) => kind === 'contacts' || kind === 'tasks').map(({ id }) => id);
    return [...new Set([...named, ...called, ...always])].flatMap((id) => collections.get(id) ?? []);
  }

  private context(turn: Turn, { typed, dayFirst, at }: Pick<Sent, 'typed' | 'dayFirst' | 'at'>): GateContext {
    const readable = this.readable(turn.scope);
    const collections = this.collections();
    const { sentences, named } = this.message(turn, typed);
    const lens = organizationLens(this.store, sentences.map((sentence) => sentence.text).join(' '), turn.scope.kind === 'records' ? readable.has : undefined);
    return {
      sentences, named, collections, dayFirst, today: localToday(new Date(at)), names: new Names(readable.all(), collections),
      record: (id) => this.store.getRecord(id), describe: readable.describe, elsewhere: (record) => lens.out(record),
      open: (id) => opens(turn.scope, id),
      existing: (collectionId, title) => this.existing(collectionId, title),
      fitting: (id, fields) => this.writer.fitting(id, fields),
      linked: (a, b, label) => this.relationships.forRecord(a).some((link) => link.record.id === b && (!label || lower(link.label) === label)),
    };
  }
  private existing(collectionId: string, title: string) { return existing(this.store, collectionId, title); }

  private message(turn: Turn, typed: boolean) {
    let titles: Set<string> | undefined;
    return ownWords(turn.question, typed, (title) => (titles ??= new Set(this.readable(turn.scope).all().map((record) => lower(record.title)))).has(lower(title)));
  }
  private collections(only?: ReadonlySet<string>) { return changeable(this.store, only); }
  private readable(scope: ChatScope): Readable { return readableIn(this.store, scope); }

  /** Whether a message was read before, also by another window or an earlier start. */
  private known(turnId: string) {
    return Boolean(this.db.query("SELECT 1 FROM learning_items WHERE turn_id = ? AND kind = 'marker' AND (key LIKE 'change:n:%' OR key LIKE 'plan:%' OR key = ?) LIMIT 1").get(turnId, NOTE));
  }
  private setNote(threadId: string, turnId: string, note: ChangeNote) { this.mark(threadId, turnId, NOTE, { note }); }
  private mark(threadId: string, turnId: string, key: string, mark: Mark) {
    const time = this.now();
    this.db.query(`INSERT OR IGNORE INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at)
      VALUES (?, ?, ?, 'marker', ?, ?, 'local', 'read', ?, ?)`).run(randomUUID(), threadId, turnId, key, JSON.stringify(mark), time, time);
  }
  /** Whether the answer says that it changed something. A new answer to the same message is looked at again. */
  private claims(threadId: string, turnId: string) {
    if (claimsChange(this.turn(threadId, turnId).answer)) this.mark(threadId, turnId, CLAIM, { note: 'claim' });
    else this.db.query('DELETE FROM learning_items WHERE turn_id = ? AND key = ?').run(turnId, CLAIM);
  }
  /** Whether something was saved from this message, by a card or by what Lumen connects on its own when that is turned on. */
  private didSave(turnId: string) {
    return Boolean(this.db.query(`SELECT 1 FROM learning_items WHERE turn_id = ? AND ((${ANY} AND result IS NOT NULL) OR (kind != 'marker' AND status IN ('auto', 'accepted'))) LIMIT 1`).get(turnId));
  }

  private insert(turn: Turn, key: string, payload: ChangePayload) {
    const [id, time] = [randomUUID(), this.now()];
    this.db.query(`INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at)
      VALUES (?, ?, ?, 'marker', ?, ?, 'model', 'open', ?, ?)`).run(id, this.threadOf(turn.id), turn.id, key, JSON.stringify(payload), time, time);
    return id;
  }
  private write(row: Row, payload: ChangePayload) { this.db.query('UPDATE learning_items SET payload = ? WHERE id = ?').run(JSON.stringify(payload), row.id); }
  private save(row: Row, status: Row['status'], result?: ChangeResult) {
    this.db.query('UPDATE learning_items SET status = ?, result = coalesce(?, result), updated_at = max(updated_at + 1, ?) WHERE id = ?')
      .run(status, result ? JSON.stringify(result) : null, this.now(), row.id);
  }
  private row(threadId: string, id: string): Row {
    const row = this.db.query("SELECT * FROM learning_items WHERE id = ? AND thread_id = ? AND kind = 'marker' AND key LIKE 'change:%' AND key NOT IN (?, ?)").get(id, threadId, NOTE, CLAIM) as Row | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }
  private inThread(threadId: string, turnId: string) { return Boolean(this.db.query('SELECT 1 FROM chat_turns WHERE id = ? AND thread_id = ?').get(turnId, threadId)); }
  private threadOf(turnId: string) { return (this.db.query('SELECT thread_id AS id FROM chat_turns WHERE id = ?').get(turnId) as { id: string }).id; }
  private scope(threadId: string) { return scopeOf(this.store, threadId); }
  private turn(threadId: string, turnId: string) { return turnOf(this.store, threadId, turnId); }

  private one(threadId: string, id: string) { return this.view(this.row(threadId, id), this.readable(this.scope(threadId))); }
  private view(row: Row, readable: Readable): ChangeItem {
    const payload = JSON.parse(row.payload) as ChangePayload;
    const { ops } = payload;
    // What Save would refuse is never offered, also when the records changed while the card waited.
    const waits = row.status === 'open' || row.status === 'skipped';
    const [set] = ops.filter((op) => op.op === 'set');
    const { days } = payload;
    const refused = (id: string) => waits && Boolean(set?.fields.length) && readable.has(id)
      && (days ? !days.options.every((fields) => this.writer.fitting(id, fields)) : !this.writer.fitting(id, forOne(set!.fields, payload.ask, id)));
    const left = payload.ask?.options.filter(refused) ?? [];
    const ask = payload.ask && left.length ? { ...payload.ask, options: payload.ask.options.filter((id) => !left.includes(id)), others: [...left, ...payload.ask.others ?? []] } : payload.ask;
    const result = row.result ? JSON.parse(row.result) as ChangeResult : null;
    const saved = row.status === 'accepted';
    const created = result?.made.find((op) => op.op === 'create')?.recordId;
    const live = new Map(this.store.listCollections().map((collection) => [collection.id, collection]));
    const fieldsOf = (id: string) => live.get(id)?.fields ?? [];
    const main = needed(ops).concat(ask?.options ?? [], ask?.others ?? [], created ?? []);
    const datasetOf = (id: string) => this.store.links.describe(id)?.collectionId ?? '';
    // A field can hold another record, which is shown by its title.
    const pointed = ops.flatMap((op) => op.op === 'link' ? [] : op.op === 'create' ? relations(fieldsOf(op.collectionId), op.data)
      : [...op.fields.flatMap(({ key, before, after }) => [{ [key]: before }, { [key]: after }]), ...Object.values(ask?.before ?? {})]
        .flatMap((data) => relations(fieldsOf(datasetOf(op.recordId === ASKED ? ask?.options[0] ?? '' : op.recordId)), data)));
    const ids = [...new Set([...main, ...pointed])];
    const records = Object.fromEntries(ids.map((id) => [id, this.store.links.describe(id)]));
    const first = payload.ops[0];
    const target = created ?? (first?.op === 'set' ? first.recordId : first?.op === 'link' ? first.sourceId : undefined);
    const datasets = [...new Set([...Object.values(records).flatMap((record) => record?.collectionId ?? []), ...payload.ops.flatMap((op) => op.op === 'create' ? [op.collectionId] : [])])];
    // The button says what it replaces, so the hint leaves that field out.
    const asked = new Set(ops.flatMap((op) => op.op === 'set' ? op.fields.map(({ key }) => key) : []));
    const picks = (ask?.options ?? []).flatMap((id) => records[id] ? [this.store.getRecord(id)] : []);
    const hint = ({ id, collectionId, data }: (typeof picks)[number]) => {
      const namesakes = picks.filter((other) => other.id !== id && records[other.id]!.title === records[id]!.title);
      // What two people of one name do not share comes first.
      const fields = fillable(live.get(collectionId)!).filter(({ key }) => !asked.has(key) && data[key]).map(({ type, key }) => ({ type, key, own: namesakes.some((other) => !sameValue(other.data[key], data[key])) }))
        .filter(({ type, own }) => type === 'text' || type === 'date' || (own && (type === 'number' || type === 'choice')));
      return fields.toSorted((a, b) => Number(b.own) - Number(a.own)).slice(0, 2).map(({ key }) => String(data[key]).slice(0, 60)).join(' · ');
    };
    const known = (id: string, keys: string[]) => keys.every((key) => fieldsOf(id).some((field) => field.key === key));
    const whole = ops.every((op) => op.op === 'link' || (op.op === 'create' ? live.has(op.collectionId) && known(op.collectionId, Object.keys(op.data))
      : known(datasetOf(op.recordId === ASKED ? ask?.options.find(readable.has) ?? '' : op.recordId), op.fields.map(({ key }) => key))));
    return {
      id: row.id, threadId: row.thread_id, turnId: row.turn_id, status: row.status as ChangeStatus, ops, reason: payload.reason ?? null, ask: ask ?? null, days: days ?? null,
      records, hints: Object.fromEntries(picks.map((record) => [record.id, hint(record)])), added: Object.fromEntries(picks.map(({ id, createdAt }) => [id, createdAt])), fields: Object.fromEntries(datasets.flatMap((id) => live.has(id) ? [[id, fieldsOf(id)]] : [])),
      repeats: !saved && ops.some((op) => op.op === 'set' && op.fields.some(({ key, after }) => (key === 'done' && after === true) || (key === 'status' && after === 'done'))
        && (op.recordId === ASKED ? ask?.options ?? [] : [op.recordId]).some((id) => records[id] && this.store.getRecord(id).data.repeat)),
      open: (target && target !== ASKED && records[target]) || null, same: result?.same === true, ...(result?.atOnce && { atOnce: true as const }), ...(row.status === 'undone' && created && result?.kept?.includes(created) && { kept: true as const }), old: saved ? this.old(payload, result) : [], updatedAt: row.updated_at,
      stale: waits && (!whole || Boolean(set && set.recordId !== ASKED && refused(set.recordId)) || this.renamed(ops) || needed(ops).some((id) => !readable.has(id)) || Boolean(ask && !ask.options.some(readable.has))),
    };
  }
}

/** The records a change is about, without the one that is still to be picked or made. */
const needed = (ops: readonly ChangeOp[]) => ops.flatMap((op) => op.op === 'set' ? [op.recordId] : op.op === 'link' ? [op.sourceId, op.targetId] : []).filter((id) => id !== ASKED);
const relations = (fields: readonly Field[], data: Record<string, RecordValue>) => fields.flatMap((field) => field.type === 'relation' ? relationIds(data[field.key] ?? null) : []);
