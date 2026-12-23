import { expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { type ChatStreamEvent, observedChat, type ThinkingMode } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

async function run(thinking: ThinkingMode, selected: boolean, failOutline = false, method = 'classic') {
  const temp = temporaryHome();
  const store = new Store(openDatabase(':memory:'));
  try {
    store.setSetting('retrieval.method', method);
    const usage = new UsageStore(store.db, new ModelCatalog(temp.home));
    const chats = new ChatStore(store, usage);
    const relationships = new RelationshipStore(store.db, store.links);
    const [one] = store.createRecords('default-notes', [{ title: 'Willow' }], 'model', 'sample', { synthetic: true });
    const [two] = store.createRecords('default-notes', [{ title: 'Cedar' }]);
    relationships.create({ sourceId: one!.id, targetId: two!.id, label: 'supports' });
    const calls: TextInput[] = [];
    const service = new GenerationService(store, [{
      id: 'fixture', label: 'Fixture', defaultModel: 'small', ready: async () => true, generate: async () => [],
      prepareText: async () => async (input) => {
        calls.push(input);
        input.onUsage?.({ inputTokens: 14, outputTokens: 6 });
        if (input.maxOutputTokens === 800 && failOutline) throw new Error('fixture outline failure');
        if (input.maxOutputTokens === 800) return 'Check the examples';
        input.onSummary?.('Compared the available evidence', 3);
        return 'Example [1]';
      },
    }], {}, undefined, undefined, usage);
    const thread = chats.create({ scope: selected ? { kind: 'records', ids: [one!.id] } : { kind: 'all' } });
    const result = await dispatch(chatRoutes(chats, service), new Request('http://localhost/api/chat/' + thread.id + '/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Compare records', provider: 'fixture', model: 'small', thinking, observed: observedChat(chats.detail(thread.id)) }),
    })) as Response;
    const events = (await result.text()).trim().split('\n').map((line) => JSON.parse(line) as ChatStreamEvent | { type: 'error'; code: string });
    if (failOutline) {
      expect(events.at(-1)?.type).toBe('error');
      expect(calls).toHaveLength(1);
      expect(chats.detail(thread.id).turns).toHaveLength(0);
      expect(chats.detail(thread.id).usage.requests).toBe(1);
      return { calls, turn: chats.turns(thread.id)[0]!, usage: chats.detail(thread.id).usage };
    }
    expect(events.at(-1)?.type).toBe('done');
    const detail = chats.detail(thread.id);
    const turn = detail.turns[0]!;
    expect(turn.activity?.steps).toEqual(events.flatMap((e) => e.type === 'step' ? [e.step] : []));
    expect(turn.activity?.steps.at(-1)?.kind).toBe('complete');
    // Where the records are is said to the page that waits, and only the number of all is kept.
    const places = events.flatMap((e) => e.type === 'now' && e.places ? e.places : []);
    expect(places).toEqual([{ id: 'default-notes', count: turn.activity!.steps.find((step) => step.kind === 'context')!.count! }]);
    expect(JSON.stringify(turn.activity!.steps)).not.toContain('default-notes');
    // A chosen record is all that was searched. Otherwise both were.
    expect(turn.activity?.steps.find((step) => step.kind === 'context')?.of).toBe(selected ? 1 : 2);
    expect(turn.sources.map((s) => s.id)).toEqual([selected ? one!.id : two!.id]);
    expect(JSON.stringify(calls)).toContain('synthetic sample');
    chats.remove(thread.id);
    expect(chats.turns(thread.id)).toHaveLength(0);
    return { calls, turn, usage: detail.usage };
  } finally {
    store.db.close();
    temp.cleanup();
  }
}

test('explicit chat selection excludes even directly linked neighbours', async () => {
  const { calls, turn } = await run('standard', true);
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls)).not.toContain('Cedar');
  expect(turn.activity?.summary).toBeUndefined();
});

test('a failed checklist records one request and no answer', async () => {
  const { usage } = await run('research', false, true);
  expect(usage.requests).toBe(1);
});

test('research reports both calls and keeps the public plan with the answer', async () => {
  const { calls, turn, usage } = await run('research', false);
  expect(calls).toHaveLength(2);
  expect(JSON.stringify(calls)).toContain('supports');
  expect(turn.activity?.outline).toBe('Check the examples');
  expect(turn.activity?.reasoningTokens).toBe(3);
  expect(turn.usage?.inputTokens).toBe(28);
  expect(usage.requests).toBe(2);
});

for (const method of ['lexical', 'outline', 'hybrid']) {
  test(`a scoped ${method} follow-up retains the selected record without adding its neighbour`, async () => {
    const { calls, turn } = await run('standard', true, false, method);
    expect(JSON.stringify(calls)).toContain('Willow');
    expect(JSON.stringify(calls)).not.toContain('Cedar');
    expect(turn.sources[0]).not.toHaveProperty('passage');
  });
}
