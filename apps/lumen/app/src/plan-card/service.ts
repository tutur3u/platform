import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { agree } from '../chat-changes/at-once';
import type { Reading } from '../chat-changes/reader';
import { links, withdrawSame } from '../chat-changes/receipts';
import { changeable, opens } from '../chat-changes/records';
import { type Keep, keepSchema } from '../chat-changes/added-since';
import { type Turn, turnOf } from '../chat-changes/turns';
import { chatTurns } from '../chat/given';
import type { LinkedYes } from '../chat/linked-choice';
import type { ChangeDone, ChangePayload, TellDone } from '../chat-changes/types';
import { CHANGES_SETTING } from '../chat-changes/types';
import { receipt } from '../chat-changes/write';
import type { RelationshipStore } from '../db/relationships';
import { usedTypes } from '../db/relationship-types';
import type { Store } from '../db/store';
import { ActionChanged, undoActions } from '../actions';
import { sameValue } from '../domain/fields';
import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import type { ReplyFormat } from '../generate/types';
import { placeOf } from '../models/saved';
import { checkSetup } from '../plan-setup/check';
import { NOTHING_WISHED, parseSetup, SETUP_FORMAT, setupRequest } from '../plan-setup/request';
import { namesOf, saveSetup, setupView, type StepDone } from '../plan-setup/save';
import type { SetupPlan } from '../plan-setup/types';
import { checkPlan, outdated } from './check';
import { checkContext } from './context';
import { datasetsFor, type Evidence, evidenceFor, sayable } from './evidence';
import { PlanReceipts } from './receipts';
import { readFor } from './sent';
import { OFFER_FORMAT, parsePlan, PLAN_FORMAT, planRequest } from './request';
import { chosen, MEASURED, type PlanMade, type PlanStatus, type PlanStep, type PlanView, type Proposed, type SavedPlan } from './types';
import { timedLinks } from './timed';
import { leftOut, planView } from './view';
import { parseWants, WANTS_FORMAT, wantsPrompt } from './wants';
import { PlanChanged, PlanWriter } from './write';

/** Its own key, so that a version of Lumen without plans shows nothing instead of a card it has no words for. */
const KEY = 'plan:card';
/** The same for a plan that changes datasets as well, which a version that only knows the other kind cannot show. */
const SETUP_KEY = 'plan:setup';
const OURS = `kind = 'marker' AND key IN ('${KEY}', '${SETUP_KEY}')`;
type Payload = { steps: PlanStep[]; left: PlanView['left']; setup?: SetupPlan };
/** So many records that an answer read are named on a card. The rest are counted. */
const NAMED = 2;
/** `steps`: the ones that were saved. The rest is for the history of a record, which looks for the version here. */
type Result = PlanMade & { steps: string[]; acts?: StepDone[]; kept?: string[] };
type Row = { id: string; thread_id: string; turn_id: string; payload: string; status: PlanStatus; result: string | null; updated_at: number };
/** One request to the chat's own model, with everything that is checked right before the words leave. */
export type AskModel = (prompt: { system: string; prompt: string }, format: ReplyFormat, kept: () => void) => Promise<string>;

const actSchema = z.strictObject({ updatedAt: z.int().nonnegative(), steps: z.array(z.string().max(12)).min(1).max(60).optional(),
  /** What the card showed of each step that changes a dataset. */
  seen: z.record(z.string().max(12), z.string().max(32)).optional(), keep: keepSchema.optional() });
const undoSchema = z.strictObject({ keep: keepSchema.optional() });
/** A message of one of these kinds changes nothing, whatever it says. */
const NOTHING: readonly Reading['message'][] = ['past', 'not real'];

/**
 * Plans of several steps for a message that asks for more than one plain change. A cloud model of a measured maker proposes them, the checks decide,
 * and only a press on Save writes them, as a whole.
 */
export class ChatPlans {
  readonly receipts: PlanReceipts;
  private readonly writer: PlanWriter;
  constructor(private readonly store: Store, private readonly relationships: RelationshipStore, private readonly generation: Pick<GenerationService, 'describe'>, private readonly now: () => number = Date.now, private readonly measured = MEASURED, paused = false) {
    this.receipts = new PlanReceipts(store, now);
    this.writer = new PlanWriter(store, relationships);
    if (!paused) this.receipts.sweep();
  }
  private get db() { return this.store.db; }

  /** Models on this computer, and those of makers that were not measured yet, keep to single changes, which are checked word by word. */
  able({ provider, model }: Pick<Turn, 'provider' | 'model'>) {
    const known = this.measured.includes(provider) ? this.generation.describe(provider) : null;
    return known !== null && placeOf(this.store, provider, model, known.local) === 'cloud';
  }
  has(turnId: string) { return Boolean(this.db.query(`SELECT 1 FROM learning_items WHERE turn_id = ? AND ${OURS}`).get(turnId)); }

  /**
   * Works out a plan and returns what keeps it, to be called in the transaction that ends the reading. Null when the message
   * asks for none. `reading` is what was read for single changes, when that was tried, and `single` the one card that came of it.
   * That reading sees no record, no quoted title and no "it", so one change can be a part of what was asked. The plan is
   * worked out as well, and the single card stays when both say the same or the plan has nothing. Two people that are said
   * to have something in common look like a connection to it. So a single connection needs the plan to say so too.
   * `whole` is the same card when it holds everything that was read. 'same' says that both found exactly that and nothing else.
   */
  async propose(turn: Turn, sent: { typed: boolean; dayFirst: boolean; linked?: LinkedYes; at: number }, reading: Reading | null, single: ChangePayload | null, send: AskModel, whole = single): Promise<(() => 'made' | 'single' | 'same' | 'refused' | 'none') | null> {
    if (reading && NOTHING.includes(reading.message)) return null;
    const look = () => evidenceFor(this.store, this.relationships, turn, sent, sent.at);
    let evidence = look();
    const kept = () => this.same(evidence, look());
    const ask: AskModel = ({ system, prompt }, format, still) => send({ system, prompt: sayable(this.store, turn, evidence)(prompt) }, format, still);
    let agrees = reading?.agrees ?? false;
    // "Yes, add both" is a request as well as a yes. Only a yes lets the answer give a title, so that is asked whenever there is an answer to agree to.
    const asks = reading?.message === 'request';
    // Whether it wants entries changed, and whether it can want a dataset or a field. A fact about somebody wants none.
    let [records, setup] = [true, asks || agrees];
    if (!agrees && !(asks ? evidence.offer === null : reading?.changes.length)) {
      const wants = parseWants(await ask(wantsPrompt(turn.question, evidence.offer ?? ''), WANTS_FORMAT, kept));
      if (!wants && !asks) return null;
      agrees = wants?.offer ?? false;
      [records, setup] = [asks || wants!.change, wants?.setup ?? false];
      evidence = look();
    }
    const offered = agrees ? evidence.offer : null;
    // A request of its own, with no record in it. A reply that is none leaves the rest of the message as it is.
    const wished = setup ? parseSetup(await ask(setupRequest({ message: turn.question, earlier: evidence.earlier.map(({ question }) => question), offered,
      collections: [...evidence.context.collections.values()].filter(({ id }) => opens(turn.scope, id)), types: turn.scope.kind === 'all' ? usedTypes(this.store) : [] }), SETUP_FORMAT, kept)) ?? NOTHING_WISHED : NOTHING_WISHED;
    // Who only wants a dataset gets no step for the records in its place.
    const proposed = (wished.asks ? wished.rest : records) ? await this.steps(turn, evidence, offered, (prompt, format) => ask(prompt, format, kept)) : [];
    const joins = single?.ops.some(({ op }) => op === 'link') && single.ops.length === 1;
    if (!proposed.length && !wished.asks) return joins ? () => 'refused' : null;
    return () => {
      // As the records are now. The reply can have taken a while.
      const context = { ...look().context, agreed: offered !== null };
      const made = checkSetup(wished.steps, { ...context, ...this.reach(turn) });
      let { steps, left } = checkPlan(proposed, context);
      const found = steps.length || (made.steps.length && wished.rest) ? besides(single, reading, steps) : null;
      if (found) ({ steps, left } = checkPlan([...proposed, found], context));
      const main = steps.filter((step) => !(step.do === 'edit' && step.with));
      const timed = timedLinks(steps, context, (id) => this.store.links.describe(id)?.title ?? '');
      // A dataset that is wanted as well, or a time that cannot be kept, is more than the one change.
      if (whole && !wished.asks && !timed.length && agree(whole, steps) && left.every(({ reason }) => reason === 'there')) return 'same';
      // The single card has no line for a time that cannot be kept.
      if (single && !wished.asks && (!timed.length || single.ask) && (main.length ? main.length === 1 && alike(single, main[0]!) : !joins)) return 'single';
      if (!steps.length && !made.steps.length) return wished.asks || left.some(({ reason }) => reason !== 'there') ? 'refused' : 'none';
      // Nothing of the message goes missing without a word.
      if (wished.rest && !steps.length && !left.length) made.left.push({ reason: 'rest' });
      this.insert(turn, { steps, left: [...leftOut(left, steps, context), ...timed], ...((made.steps.length || made.left.length) && { setup: made }) });
      return 'made';
    };
  }
  /** The steps for records, as the model proposes them. */
  private async steps(turn: Turn, evidence: Evidence, offered: string | null, ask: (prompt: { system: string; prompt: string }, format: ReplyFormat) => Promise<string>) {
    const { system, prompt, numbers } = planRequest({ message: turn.question, today: evidence.context.today, earlier: evidence.earlier, answer: evidence.answer, offered,
      records: evidence.records.map((record, index) => ({ number: index + 1, record })), collections: datasetsFor(evidence, turn.scope) }, this.relationships);
    const proposed = parsePlan(await ask({ system, prompt }, offered === null ? PLAN_FORMAT : OFFER_FORMAT), numbers, offered !== null);
    if (!proposed) throw new LumenError('invalid_output', 502);
    return proposed;
  }
  /** The datasets this chat may change, as they are now, and what changes them. */
  private reach(turn: Turn) { return { scope: turn.scope, collections: changeable(this.store), at: { store: this.store, relationships: this.relationships } }; }
  /** Records that changed, went or may not be read any more since the words were put together, or another choice about linked ones. They do not leave then. */
  private same(then: Evidence, now: Evidence) {
    const said = ({ versions, earlier, answer, offer, links }: Evidence) => JSON.stringify([[...versions], earlier, answer, offer, links]);
    if (said(then) !== said(now)) throw new LumenError('learning_stale', 409);
  }

  thread(threadId: string): PlanView[] {
    const rows = this.db.query(`SELECT * FROM learning_items WHERE thread_id = ? AND ${OURS} ORDER BY created_at, rowid`).all(threadId) as Row[];
    return rows.map((row) => this.view(row));
  }

  /** What a button on a card does. It counts only for the card as it was on screen. */
  act(threadId: string, id: string, action: string, body: unknown, tell?: TellDone): PlanView {
    const input = actSchema.safeParse(body);
    if (!input.success) throw new LumenError('invalid_request');
    const done = this.db.transaction((): ChangeDone | undefined => {
      const row = this.row(threadId, id);
      const from = { apply: ['open', 'skipped'], skip: ['open'], show: ['skipped'], undo: ['accepted'] }[action];
      if (!from) throw new LumenError('not_found', 404);
      // Done already, here or in another window. A repeated press writes nothing and gets the card as it is.
      if (!from.includes(this.status(row))) return;
      if (row.updated_at !== input.data.updatedAt) throw new LumenError('learning_stale', 409);
      if (action === 'apply') { this.apply(row, input.data.steps, input.data.seen); return 'chat.change.saved'; }
      if (action === 'undo') { this.takeBack(id, input.data.keep); return 'chat.change.undone'; }
      this.save(row, action === 'skip' ? 'skipped' : 'open');
      return action === 'skip' ? 'chat.card.away' : 'chat.card.shown';
    }).immediate();
    if (done) tell?.(done, id);
    return this.view(this.row(threadId, id));
  }

  /** The plans that can be taken back, the newest first. */
  saved(): SavedPlan[] {
    return this.receipts.list().map(({ id, receipt: { at, steps, threadId, made, acts = [] } }) => ({
      id, at, steps, ...(this.db.query('SELECT 1 FROM chat_threads WHERE id = ?').get(threadId) ? { threadId } : {}),
      records: [...new Set(made.flatMap((op) => op.op === 'link' ? [] : [op.recordId]))].flatMap((record) => { const known = this.store.links.describe(record); return known ? [{ id: record, title: known.title }] : []; }),
      ...(acts.length && { datasets: namesOf(this.store, acts) }),
    }));
  }

  /** Undo from anywhere else, also when the message or the chat is gone. */
  undo(id: string, tell?: TellDone, body: unknown = {}) {
    const input = undoSchema.safeParse(body ?? {});
    if (!input.success) throw new LumenError('invalid_request');
    const done = this.db.transaction(() => {
      const found = this.receipts.find(id);
      if (!found) throw new LumenError('not_found', 404);
      if (found.undone) return false;
      this.takeBack(id, input.data.keep);
      return true;
    }).immediate();
    if (done) tell?.('chat.change.undone', id);
  }

  private apply(row: Row, ids: string[] | undefined, seen: Record<string, string> = {}) {
    if (this.store.getSetting(CHANGES_SETTING) === 'false') throw new LumenError('chat_changes_off', 403);
    const turn = turnOf(this.store, row.thread_id, row.turn_id);
    if (turn.archived || !ids) throw new LumenError(ids ? 'learning_stale' : 'invalid_request', ids ? 409 : 400);
    const { steps, setup } = JSON.parse(row.payload) as Payload;
    const picked = chosen(steps, new Set(ids));
    const datasets = setup?.steps.filter(({ id }) => ids.includes(id)) ?? [];
    // A step that is not there, or one without the one it needs, was never offered like that.
    if (!ids.every((id) => [...picked, ...datasets].some((step) => step.id === id))) throw new LumenError('invalid_request');
    const context = this.against(turn);
    if (outdated(picked, context).size) throw new LumenError(outdated(steps, context).size ? 'learning_stale' : 'plan_apart', 409);
    const acts = saveSetup(datasets, seen, this.reach(turn));
    const made = this.writer.apply(picked, row.id, row.turn_id);
    const result: Result = { ...made, steps: [...picked, ...datasets].map(({ id }) => id), ...(acts.length && { acts }) };
    this.receipts.save(row.id, { threadId: row.thread_id, turnId: row.turn_id, steps: picked.length + datasets.length, ...made, acts });
    this.save(row, 'accepted', result);
  }

  /** The one place where a plan is taken back. Both ways to it have looked at the receipt in the same transaction. */
  private takeBack(id: string, keep?: Keep) {
    const found = this.receipts.find(id);
    if (!found) throw new LumenError('learning_stale', 409);
    try {
      this.writer.undo(this.receipts.made(found), keep);
      // The datasets last, because an entry of this plan can stand in one.
      undoActions({ store: this.store, relationships: this.relationships }, found.acts ?? []);
    } catch (error) {
      if (error instanceof ActionChanged) throw new LumenError('plan_changed', 409, error.detail);
      if (!(error instanceof PlanChanged)) throw error;
      // Which record it is, when the person can still open it.
      throw new LumenError('plan_changed', 409, this.store.links.describe(error.recordId)?.title);
    }
    this.receipts.undone(id);
    // Also a single change that was saved at once, which has a receipt here as well.
    this.db.query("UPDATE learning_items SET status = 'undone', updated_at = max(updated_at + 1, ?1), result = CASE WHEN ?2 IS NULL THEN result ELSE json_set(coalesce(result, '{}'), '$.kept', json(?2)) END WHERE id = ?3 AND kind = 'marker'")
      .run(this.now(), keep ? JSON.stringify(Object.keys(keep)) : null, id);
  }

  /** What the steps are compared with after they were made: the records of this chat as they are now. */
  private against(turn: Turn) {
    return checkContext(this.store, this.relationships, { scope: turn.scope, message: turn.question, typed: true, known: new Set(), today: '', dayFirst: false });
  }
  /** An older version of Lumen can have dropped or kept the row, so the receipt decides. */
  private status(row: Row): PlanStatus { return row.status === 'accepted' && this.receipts.find(row.id)?.undone ? 'undone' : row.status; }

  private view(row: Row): PlanView {
    const { steps, left, setup } = JSON.parse(row.payload) as Payload;
    const status = this.status(row);
    const result = row.result ? JSON.parse(row.result) as Result : null;
    const shown = result && status !== 'open' && status !== 'skipped' ? written(steps.filter(({ id }) => result.steps.includes(id)), result) : steps;
    const turn = turnOf(this.store, row.thread_id, row.turn_id);
    const context = this.against(turn);
    const waits = status === 'open' || status === 'skipped';
    const datasets = setup && { ...setup, steps: waits ? setup.steps : setup.steps.filter(({ id }) => result?.steps.includes(id)) };
    // By the list of the chat, which loses what is deleted for good. An id in the plan itself would take the card along then.
    const all = shown.some(({ of }) => of === 'answer') ? chatTurns(this.store, turn.threadId) : [];
    const read = readFor(all.slice(0, Math.max(0, all.findIndex(({ id }) => id === turn.id)))).filter(context.readable);
    return planView({ id: row.id, threadId: row.thread_id, turnId: row.turn_id, status, ...(status === 'undone' && result?.kept && { kept: result.made.flatMap((op) => op.op === 'create' && result.kept!.includes(op.recordId) ? [op.recordId] : []) }), steps: shown, left: status === 'open' ? left : [], ...(read.length && { read: { records: read.slice(0, NAMED), more: Math.max(0, read.length - NAMED) } }), ...(datasets && { setup: setupView(datasets, waits, this.reach(turn), result?.acts) }), updatedAt: row.updated_at }, this.store, context);
  }

  private insert(turn: Turn, payload: Payload) {
    const time = this.now();
    this.db.query(`INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at)
      SELECT ?1, thread_id, id, 'marker', ?2, ?3, 'model', 'open', ?4, ?4 FROM chat_turns WHERE id = ?5`).run(randomUUID(), payload.setup ? SETUP_KEY : KEY, JSON.stringify(payload), time, turn.id);
    withdrawSame(this.db, turn.id, links(payload.steps));
  }
  private save(row: Row, status: PlanStatus, result?: Result) {
    this.db.query('UPDATE learning_items SET status = ?, result = coalesce(?, result), updated_at = max(updated_at + 1, ?) WHERE id = ?').run(status, result ? JSON.stringify(result) : null, this.now(), row.id);
  }
  private row(threadId: string, id: string): Row {
    const row = this.db.query(`SELECT * FROM learning_items WHERE id = ? AND thread_id = ? AND ${OURS}`).get(id, threadId) as Row | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }
}

/** Whether a single card is about the same as the one step of a plan. Its own checks are the stricter ones, and it can ask who is meant. */
function alike({ ops, ask }: ChangePayload, step: PlanStep) {
  const [op] = ops;
  if (op?.op === 'create') return step.do === 'add' && step.collectionId === op.collectionId;
  if (op?.op === 'link') return step.do === 'connect' && (Boolean(ask) || [op.sourceId, op.targetId].sort().join() === [step.from, step.to].sort().join());
  return op?.op === 'set' && step.do === 'edit' && op.fields.some(({ key }) => key === step.field) && (Boolean(ask) || op.recordId === step.recordId);
}

/** A value that the stricter reading found and the plan has not. When the plan gives it to another record, the two disagree and the plan counts. */
function besides(single: ChangePayload | null, reading: Reading | null, steps: readonly PlanStep[]): Proposed | null {
  const [op] = single?.ops ?? [];
  if (!single || single.ask || single.days || single.reason || op?.op !== 'set') return null;
  const [{ key, after }] = op.fields as [typeof op.fields[number]];
  if (steps.some((step) => alike(single, step) || (step.do === 'edit' && sameValue(step.after, after)))) return null;
  return { do: 'edit', record: op.recordId, field: key, value: reading!.changes[0]!.value };
}

/** The steps with what was really written. A repeating task that is done went on to its next day, and its line says that. */
function written(steps: readonly PlanStep[], { made }: PlanMade): PlanStep[] {
  const seen = new Set<string>();
  return steps.flatMap((step): PlanStep[] => {
    if (step.do !== 'edit') return [step];
    const op = made.find((each) => each.op === 'set' && each.recordId === step.recordId);
    if (op?.op !== 'set') return [step];
    const own = steps.flatMap((each) => each.do === 'edit' && each.recordId === step.recordId ? [{ key: each.field, before: each.before, after: each.after }] : []);
    const fields = receipt(own, op.fields);
    if (fields.some(({ key }) => key === step.field)) return [step];
    if (seen.has(step.recordId)) return [];
    seen.add(step.recordId);
    return fields.filter(({ key }) => !own.some((each) => each.key === key)).map(({ key, before, after }): PlanStep => ({ id: `${step.id}-${key}`, do: 'edit', recordId: step.recordId, field: key, before, after }));
  });
}
