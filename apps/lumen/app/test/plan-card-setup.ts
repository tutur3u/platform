import type { LinkedYes } from '../src/chat/linked-choice';
import { type ChatActivity, type ChatScope, observedChat } from '../src/chat/types';
import { checkPlan } from '../src/plan-card/check';
import { checkContext } from '../src/plan-card/context';
import { type Before, type Checked, chosen, type PlanStep, type PlanView, type Proposed } from '../src/plan-card/types';
import { sentFor } from '../src/plan-card/sent';
import { ChatPlans } from '../src/plan-card/service';
import { PlanWriter } from '../src/plan-card/write';
import { changesSetup } from './chat-changes-setup';

export const TODAY = '2026-12-23';
/** What is kept with an answer that was given these records. */
const activityWith = (records: { id: string; version: number }[], more: Partial<ChatActivity> = {}, within?: string[]): ChatActivity => ({ mode: 'standard', steps: [], given: { at: Date.now(), edges: Number.MAX_SAFE_INTEGER, named: [], start: null, records, ...(within && { within }) }, ...more });
const answered = (ids: string[]) => ({ id: 'before', question: '', answer: '', sources: [], createdAt: Date.now(), activity: activityWith(ids.map((id) => ({ id, version: 1 }))) });
/** The parts of a plan before any model: a message, the steps somebody proposes, what is left of them, Save and Undo. */
export function planSetup() {
  const at = changesSetup();
  const writer = new PlanWriter(at.store, at.relationships);
  const live = () => at.store.listCollections().flatMap(({ id }) => at.store.links.titlesInOrder(id).map((record) => record.id));
  const context = (message: string, { scope = { kind: 'all' }, known, typed = true, before = [], agreed = before.length > 0, complete = true }: { scope?: ChatScope; known?: string[]; typed?: boolean; before?: Before[]; agreed?: boolean; complete?: boolean } = {}) => {
    const ids = known ?? live();
    // What the answer before was made from: the known records and what the person said.
    const sent = () => { const all = sentFor(at.store, [answered(ids)]); return { complete, sources: [...all.sources, ...before.filter(({ of }) => of === 'message').map(({ text }) => ({ text, said: true as const, at: 0 }))] }; };
    return { ...checkContext(at.store, at.relationships, { scope, message, typed, before, sent, known: new Set(ids), today: TODAY, dayFirst: false }), agreed };
  };
  const check = (message: string, proposed: Proposed[], options?: Parameters<typeof context>[1]) => checkPlan(proposed, context(message, options));
  const save = (steps: PlanStep[], ids = steps.map(({ id }) => id)) => at.store.db.transaction(() => writer.apply(chosen(steps, new Set(ids)), 'plan-1', 'turn-1'))();
  const undo = (made: ReturnType<typeof save>) => at.store.db.transaction(() => writer.undo(made))();
  const task = (title: string, data: object = {}) => at.store.createRecords('default-tasks', [{ title, ...data }])[0]!.id;
  const event = (title: string, data: object) => at.store.createRecords('default-events', [{ title, ...data }])[0]!.id;
  const link = (sourceId: string, targetId: string, label = '') => at.relationships.create({ sourceId, targetId, label }).relationship;
  return { ...at, writer, context, check, save, undo, task, event, link };
}
export const reasons = ({ left }: Checked) => left.map(({ reason }) => reason);
export const edit = (record: string, field: string, value: string, from?: { record: string; field: string }): Proposed => ({ do: 'edit', record, field, value, ...(from && { from }) });

/** What the short question says to a request that agrees to nothing. It is asked once there is an answer to agree to. */
export const NO_YES = '{"change":true,"offer":false}';
export const step = (parts: Record<string, string>) => ({ record: '', field: '', value: '', from: '', from_field: '', to: '', ...parts });
export const planReply = (steps: Record<string, string>[], asks = true) => JSON.stringify({ asks, steps: steps.map(step) });
/** A chat whose model is one of a cloud, with a stand-in for its replies. */
export function planChat(local = false, isPrivate?: boolean) {
  const at = planSetup();
  const plans = new ChatPlans(at.store, at.relationships, { describe: () => ({ label: 'Stand-in', defaultModel: 'small', local }) }, () => Date.now() + at.clock.ahead);
  const changes = at.make(plans, isPrivate);
  let last = 0;
  /** Sends a message whose answer used these records, and lets it be read. `given`: what was sent for it, null for an answer from before that was kept. `replies` are what the model says to each request. */
  const talk = async (thread: string, question: string, replies: (string | object | (() => string))[], { answer = 'Fine.', used = [] as string[], typed = true, given = used as string[] | null, provider = 'openai', activity = {} as Partial<ChatActivity>, linkedThen = undefined as LinkedYes | undefined } = {}) => {
    while (Date.now() <= last) await Bun.sleep(1);
    const sent = changes.sending(typed, undefined, false, linkedThen);
    at.replies.push(...replies as never[]);
    const sources = used.map((id) => ({ ...at.store.links.describe(id)!, linked: false }));
    // A limited chat keeps that nothing but its datasets could be sent.
    const { scope, linked } = at.chats.get(thread);
    const within = scope.kind === 'collections' && !linked ? scope.ids : undefined;
    const turn = at.chats.append(thread, { question, answer, sources, provider, model: 'small', ...(given && { activity: activityWith(given.map((id) => ({ id, version: at.versions(id)[0]!.id })), activity, within) }) } as never, { observed: observedChat(at.chats.detail(thread)) }).turns.at(-1)!;
    const before = at.requests.length;
    changes.answered(thread, turn, sent);
    await changes.idle();
    last = Date.now();
    at.replies.length = 0;
    return { turn, asked: at.requests.slice(before).map(({ prompt }) => prompt) };
  };
  const plan = (thread: string) => plans.thread(thread).at(-1);
  const act = (view: PlanView, action: string, steps?: string[]) => plans.act(view.threadId, view.id, action, { updatedAt: view.updatedAt, ...(action === 'apply' && { steps: steps ?? view.steps.filter((each) => !(each.do === 'edit' && each.with)).map(({ id }) => id) }) });
  return { ...at, plans, service: changes, talk, plan, act, close: () => { changes.close(); at.close(); } };
}
