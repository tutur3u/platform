import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { type ChatActivity, observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import type { GenerationService } from '../src/generate/service';
import { LearningService } from '../src/learning/service';
import { ModelCatalog } from '../src/model-catalog/service';
import { PlanService } from '../src/plans/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

const source = { provider: 'fixture', model: 'small' };
const notes = 'default-notes';
/** As Lumen keeps it: nothing but this dataset could be sent for the answer. */
const activity: ChatActivity = { mode: 'standard', steps: [], given: { at: 1, edges: 0, named: [], start: null, records: [], within: [notes] } };
const message = { ...source, question: 'Remember that I walk every morning.', answer: 'An answer.', sources: [], activity };
const scope = { kind: 'collections', ids: [notes] };
let temp: ReturnType<typeof temporaryHome>;
let store: Store;
let chats: ChatStore;
let learning: LearningService;
let plans: PlanService;
let thread: string;

beforeEach(() => {
  temp = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  chats = new ChatStore(store, new UsageStore(store.db, new ModelCatalog(temp.home)));
  const relationships = new RelationshipStore(store.db, store.links);
  learning = new LearningService(store, relationships);
  plans = new PlanService(store, relationships, {
    workspaceText: async ({ prompt }) => ({
      text: JSON.stringify({
        records: [{ ref: 'n1', dataset: 'd1', data: { title: prompt.includes('weekends') ? 'Weekend note' : 'Planned note' } }],
        links: [],
      }),
      model: source.model, usage: undefined,
    }),
  });
  thread = chats.create({ scope }).id;
});

afterEach(() => {
  store.db.close();
  temp.cleanup();
});

for (const mode of ['off', 'review', 'auto'] as const) {
  test(`send captures ${mode} on the server before awaiting the answer`, async () => {
    learning.saveSettings({ mode });
    const generation = {
      describe: () => undefined,
      ask: async () => {
        learning.saveSettings({ mode: 'auto' });
        return { answer: message.answer, sources: [] };
      },
    } as unknown as GenerationService;
    const response = await dispatch(chatRoutes(chats, generation), new Request(`http://localhost/api/chat/${thread}/send`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...source, observed: observedChat(chats.detail(thread)), question: message.question, learningMode: 'auto', learnOnSend: true }),
    })) as Response;
    expect(await response.text()).toContain('"type":"done"');
    const turn = chats.turns(thread)[0]!;
    expect(turn.learnOnSend).toBe(mode !== 'off');
    const fresh = learning.scan(thread, turn.id, true);
    expect(fresh.items.map((item) => item.status)).toEqual(mode === 'off' ? [] : [mode === 'review' ? 'proposed' : 'auto']);
    if (mode === 'off') {
      expect(learning.scan(thread, turn.id, false).items.map((item) => item.status)).toEqual(['proposed']);
    }
    learning.scan(thread, turn.id, true);
    expect(store.getCollection(notes).count).toBe(mode === 'auto' ? 1 : 0);
  });
}

test('reviewing an auto turn under a stricter setting prevents later promotion', () => {
  learning.saveSettings({ mode: 'auto' });
  const turn = chats.append(thread, message).turns[0]!;
  learning.saveSettings({ mode: 'review' });
  expect(learning.scan(thread, turn.id, true).items[0]?.status).toBe('proposed');
  learning.saveSettings({ mode: 'auto' });
  expect(learning.scan(thread, turn.id, true).items[0]?.status).toBe('proposed');
  expect(store.getCollection(notes).count).toBe(0);
});

function replacement(replace: string) {
  return { replace, observed: observedChat(chats.detail(thread)) };
}

async function applyPlan(turnId: string) {
  const turnRevision = chats.turns(thread).find((turn) => turn.id === turnId)!.createdAt;
  const preview = await plans.generate(thread, turnId, { ...source, turnRevision, source: 'answer', previous: null, scope, locale: 'en' });
  const ready = plans.act(thread, turnId, { action: 'review', id: preview.id, revision: preview.revision, draft: preview.draft });
  return plans.act(thread, turnId, { action: 'apply', confirmed: true, id: ready.id, revision: ready.revision });
}

test('regeneration preserves both receipts and undo without a second auto application', async () => {
  learning.saveSettings({ mode: 'auto' });
  const original = chats.append(thread, message).turns[0]!;
  const [fact] = learning.scan(thread, original.id, true).items;
  const plan = await applyPlan(original.id);
  const [next] = chats.append(thread, { ...message, answer: 'Another answer.' }, replacement(original.id)).turns;
  expect(next).toMatchObject({ id: original.id, learnOnSend: false, hasLearningReceipt: true, answer: 'Another answer.' });
  expect(learning.scan(thread, next!.id, true).items).toEqual([fact!]);
  expect(plans.list(thread)).toEqual([plan]);
  expect(store.getCollection(notes).count).toBe(2);
  expect(learning.undo(fact!.id).status).toBe('undone');
  expect(plans.act(thread, original.id, { action: 'undo', id: plan.id, revision: plan.revision }).status).toBe('undone');
  const again = chats.append(thread, message, replacement(next!.id)).turns[0]!;
  expect(learning.scan(thread, again.id, true).items[0]?.status).toBe('undone');
  expect(store.getCollection(notes).count).toBe(0);
});

test('even a never-scanned question cannot learn automatically on regeneration', () => {
  learning.saveSettings({ mode: 'auto' });
  const first = chats.append(thread, message).turns[0]!;
  const repeated = chats.append(thread, message, replacement(first.id)).turns[0]!;
  expect(learning.scan(thread, repeated.id, true).items).toEqual([]);
  expect(store.getCollection(notes).count).toBe(0);
});

test('edits retain undo under the original IDs and discard unrelated proposals and previews', async () => {
  learning.saveSettings({ mode: 'review' });
  const first = chats.append(thread, { ...message, question: message.question + ' I read fiction every night.' }).turns[0]!;
  const [keep, discard] = learning.scan(thread, first.id, true).items;
  learning.accept(keep!.id, {});
  const plan = await applyPlan(first.id);
  const later = chats.append(thread, { ...message, question: 'I swim on weekends.' }).turns[1]!;
  const [another] = learning.scan(thread, later.id, true).items;
  learning.accept(another!.id, {});
  const preview = await plans.generate(thread, later.id, { ...source, turnRevision: later.createdAt, source: 'question', previous: null, scope, locale: 'en' });
  expect(preview.status).toBe('review');
  const edit = chats.append(thread, { ...message, question: 'I play tennis.' }, replacement(first.id));
  expect(edit.turns).toHaveLength(1);
  const changed = edit.turns[0]!;
  expect(changed.id).not.toBe(first.id);
  expect(changed.priorReceipts?.map((item) => item.id).sort()).toEqual([first.id, later.id].sort());
  expect(learning.list(changed.id).items).toEqual([]);
  expect(store.db.query('SELECT question, answer, sources FROM chat_turns WHERE id = ?').get(first.id))
    .toEqual({ question: '', answer: '', sources: '[]' });
  expect(learning.list(first.id).items.map((item) => item.id)).toEqual([keep!.id]);
  expect(() => learning.accept(discard!.id, {})).toThrow('not_found');
  expect(learning.review()).toEqual([]);
  expect(plans.list(thread)).toEqual([plan]);
  expect(learning.scan(thread, changed.id, true).items).toMatchObject([{ payload: { text: 'I play tennis.' } }]);
  const final = chats.append(thread, { ...message, question: 'What time is it?' }, replacement(changed.id)).turns[0]!;
  expect(final.priorReceipts).toEqual(changed.priorReceipts);
  expect(learning.review()).toEqual([]);
  expect(learning.undo(keep!.id).status).toBe('undone');
  expect(learning.undo(keep!.id).status).toBe('undone');
  expect(() => learning.accept(keep!.id, {})).toThrow('learning_stale');
  expect(learning.undo(another!.id).status).toBe('undone');
  expect(plans.act(thread, first.id, { action: 'undo', id: plan.id, revision: plan.revision }).status).toBe('undone');
  expect(store.getCollection(notes).count).toBe(0);
  chats.remove(thread);
  expect(plans.list(thread)).toEqual([]);
  expect(learning.list(first.id).items).toEqual([]);
});
