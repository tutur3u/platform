import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type AddedSince, AddedToNew } from '../src/chat-changes/added-since';
import { ChatStore } from '../src/chat/store';
import { type ChatActivity, type ChatScope, observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { Facts } from '../src/facts/service';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { PlanService } from '../src/plans/service';
import type { Plan } from '../src/plans/types';
import { planRoutes } from '../src/server/plan-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { canaryKey, temporaryHome } from './helpers';

const notes = 'default-notes';
const tasks = 'default-tasks';
const source = { provider: 'fixture', model: 'fixture-small' };
const proposal = {
  records: [
    { ref: 'n1', dataset: 'd1', data: { title: 'Schedule launch', body: 'Prepare first draft' } },
    { ref: 'n2', dataset: 'd2', data: { title: 'Book venue', priority: 'high' } },
  ],
  links: [{ from: 'n1', to: 'n2', label: 'requires' }, { from: 'n2', to: 'r1', label: 'owner' }],
};
const single = { records: [proposal.records[0]!], links: [] };
let store: Store;
let relationships: RelationshipStore;
let chat: ChatStore;
let plans: PlanService;
let usage: UsageStore;
let calls: TextInput[];
let generation: GenerationService;
let respond: (input: TextInput) => string | Promise<string>;
let temporary: ReturnType<typeof temporaryHome>;

beforeEach(() => {
  temporary = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  usage = new UsageStore(store.db, new ModelCatalog(temporary.home));
  chat = new ChatStore(store, usage);
  relationships = new RelationshipStore(store.db, store.links);
  calls = [];
  respond = () => JSON.stringify(proposal);
  generation = new GenerationService(store, [{
    id: source.provider, label: 'Fixture', defaultModel: source.model,
    ready: async () => true, generate: async () => [],
    prepareText: async () => async (input) => {
      calls.push(input);
      input.onUsage?.({ inputTokens: 17, outputTokens: 8 });
      return respond(input);
    },
  }], {}, undefined, undefined, usage);
  plans = new PlanService(store, relationships, generation);
});

afterEach(() => {
  store.db.close();
  temporary.cleanup();
});

/** What Undo says it found. */
function added(work: () => unknown): AddedSince[] {
  try { work(); } catch (error) { if (error instanceof AddedToNew) return error.entries; throw error; }
  throw new Error('Expected a refusal');
}

function fixture(scope: ChatScope = { kind: 'collections', ids: [notes, tasks] }, answer = 'Schedule launch. Book venue with Sam.') {
  const thread = chat.create({ scope });
  // As Lumen keeps it: in a chat about datasets, nothing but those could be sent for the answer.
  const activity: ChatActivity = { mode: 'standard', steps: [], given: { at: 1, edges: 0, named: [], start: null, records: [], within: scope.kind === 'collections' ? scope.ids : undefined } };
  const message = { ...source, question: 'Private question', answer, sources: [], activity };
  const turn = chat.append(thread.id, message).turns[0]!;
  const request = { ...source, turnRevision: turn.createdAt, source: 'answer', locale: 'en', scope, previous: null };
  const generate = (body: unknown = request, signal?: AbortSignal) => plans.generate(thread.id, turn.id, body, signal);
  const act = (item: Plan, fields: object) => plans.act(thread.id, turn.id, { ...fields, id: item.id, revision: item.revision });
  const review = (item: Plan) => act(item, { action: 'review', draft: item.draft });
  const apply = (item: Plan) => act(item, { action: 'apply', confirmed: true });
  return { thread, turn, message, request, generate, act, review, apply };
}

test('one scoped call, editable records, exact confirmation, linked creation, provenance and replay protection', async () => {
  const sam = store.createRecords(notes, [{ title: 'Sam', body: 'Private body' }])[0]!;
  store.createRecords('default-contacts', [{ name: 'Sam', note: 'Out of scope' }]);
  const f = fixture();
  const preview = await f.generate();
  expect(preview.status).toBe('review');
  expect(preview.usage?.totalTokens).toBe(25);
  expect(usage.thread(f.thread.id)).toMatchObject({ requests: 1, totalTokens: 25 });
  const prompt = calls[0]!.messages[0]!.content;
  expect(prompt).toContain('Sam');
  for (const value of [sam.id, 'Private body', 'Private question', 'Contacts', 'Out of scope']) {
    expect(prompt).not.toContain(value);
  }
  expect(store.getCollection(tasks).count).toBe(0);
  expect(() => f.apply(preview)).toThrow('plan_stale');
  preview.draft!.records[0]!.data.title = 'Launch schedule';
  const ready = f.review(preview);
  expect(() => f.review(preview)).toThrow('plan_stale');
  expect(() => f.act(ready, { action: 'apply' })).toThrow('invalid_request');
  expect(() => f.act(ready, { action: 'apply', confirmed: true, draft: {} })).toThrow('invalid_request');
  const applied = f.apply(ready);
  expect(() => f.apply(ready)).toThrow('plan_stale');
  expect(plans.list(f.thread.id)[0]).toMatchObject({ id: applied.id, status: 'applied' });
  const [a, b] = applied.result!.records;
  expect(store.getRecord(a!.id).data.title).toBe('Launch schedule');
  expect(store.getRecord(b!.id).data.priority).toBe('high');
  expect(ready.draft!.records[1]!.data).toMatchObject({ done: false, status: 'todo' });
  expect(store.getRecord(b!.id).data).toEqual(ready.draft!.records[1]!.data);
  expect(relationships.linked(a!.id, b!.id)).toBe(true);
  expect(relationships.linked(b!.id, sam.id)).toBe(true);
  expect(relationships.get(applied.result!.links[0]!.id).originRef).toBe(applied.id);
  expect(store.db.query('SELECT actor, model FROM record_versions WHERE record_id = ?').get(a!.id))
    .toMatchObject({ actor: 'model', model: source.model });
  store.updateRecord(a!.id, { title: 'Edited afterwards' });
  expect(added(() => f.act(applied, { action: 'undo' }))).toMatchObject([{ recordId: a!.id, title: 'Edited afterwards', changed: ['title', 'body'], back: [] }]);
  // Nothing of it was undone yet.
  expect(relationships.linked(a!.id, b!.id)).toBe(true);
  expect(plans.list(f.thread.id)[0]).toMatchObject({ id: applied.id, status: 'applied' });
  const undone = f.act(applied, { action: 'undo', keep: { [a!.id]: [] } });
  expect(undone.result).toMatchObject({ keptRecords: 1, keptLinks: 0 });
  expect(store.getRecord(a!.id).data.title).toBe('Edited afterwards');
  expect(store.links.describe(b!.id)).toBeNull();
  expect(store.getRecord(sam.id).data.title).toBe('Sam');
  expect(() => f.act(applied, { action: 'undo' })).toThrow('plan_stale');
  await expect(f.generate()).rejects.toThrow('plan_stale');
  expect(calls).toHaveLength(1);
});

test('undo keeps relabelled relationships and independently linked new records', async () => {
  const sam = store.createRecords(notes, [{ title: 'Sam' }])[0]!;
  const f = fixture();
  const applied = f.apply(f.review(await f.generate()));
  const result = applied.result!;
  relationships.relabel(result.links[1]!.id, 'reviewer');
  relationships.create({ sourceId: result.records[0]!.id, targetId: sam.id, label: 'new' });
  const entries = added(() => f.act(applied, { action: 'undo' }));
  expect(entries.map(({ title, connected }) => [title, connected.names])).toEqual([['Schedule launch', ['Sam']], ['Book venue', ['Sam']]]);
  const undone = f.act(applied, { action: 'undo', keep: Object.fromEntries(entries.map(({ recordId, back }) => [recordId, back])) });
  expect(undone.result).toMatchObject({ keptRecords: 2, keptLinks: 1 });
  expect(relationships.get(result.links[1]!.id)).toMatchObject({ status: 'active', label: 'reviewer' });
});

test('undo keeps a new record with a fact or a file, says which, and takes back the rest', async () => {
  store.createRecords(notes, [{ title: 'Sam' }]);
  const f = fixture();
  const applied = f.apply(f.review(await f.generate()));
  const [a, b] = applied.result!.records;
  new Facts(store).add(b!.id, { label: 'Allergy', value: 'nuts' });
  const [entry, ...more] = added(() => f.act(applied, { action: 'undo' }));
  expect(more).toEqual([]);
  expect(entry).toMatchObject({ recordId: b!.id, facts: { names: ['Allergy: nuts'], more: 0 }, changed: [], back: ['priority'] });
  expect(() => f.act(applied, { action: 'undo', keep: { [b!.id]: 'priority' } })).toThrow('invalid_request');
  const undone = f.act(applied, { action: 'undo', keep: { [b!.id]: entry!.back } });
  expect(undone).toMatchObject({ status: 'undone', result: { keptRecords: 1, keptLinks: 0 } });
  expect(store.links.describe(a!.id)).toBeNull();
  expect(store.getRecord(b!.id).data).toMatchObject({ title: 'Book venue', priority: null });
  expect(relationships.forRecord(b!.id)).toEqual([]);
});

test('undo of a plan nobody touched takes all of it away, also when a record of it is gone already', async () => {
  store.createRecords(notes, [{ title: 'Sam' }]);
  const f = fixture();
  const applied = f.apply(f.review(await f.generate()));
  store.deleteRecord(applied.result!.records[0]!.id);
  expect(f.act(applied, { action: 'undo' })).toMatchObject({ status: 'undone', result: { keptRecords: 0, keptLinks: 0 } });
  for (const { id } of applied.result!.records) expect(store.links.describe(id)).toBeNull();
});

test('empty dataset accepts a plan without retrieval, selecting only the question', async () => {
  respond = () => JSON.stringify(single);
  const f = fixture({ kind: 'collections', ids: [notes] });
  const preview = await f.generate({ ...f.request, source: 'question' });
  expect(calls[0]!.messages[0]!.content).toContain('Private question');
  expect(calls[0]!.messages[0]!.content).not.toContain('Book venue');
  expect(f.apply(f.review(preview)).result!.records).toHaveLength(1);
});

test('record scope never sends siblings or widens when a selected record disappears', async () => {
  const [sam, hidden] = store.createRecords(notes, [{ title: 'Sam' }, { title: 'Bob' }]);
  const f = fixture({ kind: 'records', ids: [sam!.id] }, 'Sam and Bob');
  respond = () => JSON.stringify({ ...single, links: [{ from: 'n1', to: 'r1', label: 'owner' }] });
  const preview = await f.generate();
  expect(preview.existing).toHaveLength(1);
  expect(preview.existing![0]!.title).toBe('Sam');
  expect(calls[0]!.messages[0]!.content).not.toContain(hidden!.id);
  store.deleteRecord(sam!.id);
  expect(() => f.review(preview)).toThrow('plan_scope');
});

test('duplicate matches and model ambiguity become clarification cards without writes', async () => {
  store.createRecords(notes, [{ title: 'Sam' }, { title: 'SAM' }]);
  const f = fixture();
  const first = await f.generate();
  expect(first.status).toBe('clarify');
  expect(first.draft).toBeUndefined();
  respond = () => JSON.stringify({ question: 'Which Sam?' });
  const retry = await f.generate({ ...f.request, previous: first.id });
  expect(retry).toMatchObject({ status: 'clarify', question: 'Which Sam?' });
  expect(() => f.apply(retry)).toThrow('plan_stale');
  expect(store.getCollection(notes).count).toBe(2);
});

test('generation reservation, cancellation, late completion and retry bounds', async () => {
  const f = fixture();
  const began = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<string>();
  respond = () => { began.resolve(); return finish.promise; };
  const work = f.generate();
  await began.promise;
  const running = plans.list(f.thread.id)[0]!;
  expect(running.status).toBe('planning');
  await expect(f.generate()).rejects.toThrow('plan_stale');
  f.act(running, { action: 'cancel' });
  expect(calls[0]!.signal.aborted).toBe(true);
  finish.resolve(JSON.stringify(single));
  expect((await work).status).toBe('cancelled');
  respond = () => 'bad output';
  const second = await f.generate({ ...f.request, previous: running.id });
  expect(second).toMatchObject({ status: 'failed', error: 'plan_invalid' });
  await expect(f.generate({ ...f.request, previous: running.id })).rejects.toThrow('plan_stale');
  const third = await f.generate({ ...f.request, previous: second.id });
  await expect(f.generate({ ...f.request, previous: third.id })).rejects.toThrow('plan_limit');
  expect(calls).toHaveLength(3);
});

test('no call for a mismatched provider, scope, absent turn or pre-aborted request', async () => {
  const f = fixture();
  await expect(f.generate({ ...f.request, model: 'other' })).rejects.toThrow('plan_stale');
  await expect(f.generate({ ...f.request, scope: { kind: 'all' } })).rejects.toThrow('plan_stale');
  await expect(plans.generate(chat.create({}).id, f.turn.id, f.request)).rejects.toThrow('plan_stale');
  await expect(f.generate(f.request, AbortSignal.abort())).rejects.toThrow('cancelled');
  expect(calls).toHaveLength(0);
});

test('a replacement answer cannot be sent to a plan from an older tab', async () => {
  const f = fixture();
  const detail = chat.append(f.thread.id, { ...f.message, answer: 'A different answer' }, {
    replace: f.turn.id, observed: observedChat(chat.detail(f.thread.id)),
  });
  expect(detail.turns[0]!.id).toBe(f.turn.id);
  expect(detail.turns[0]!.createdAt).toBeGreaterThan(f.turn.createdAt);
  await expect(f.generate()).rejects.toThrow('plan_stale');
  expect(calls).toHaveLength(0);
  expect(plans.list(f.thread.id)).toEqual([]);
});

test('regeneration during planning cascades the old turn and discards the reply', async () => {
  const f = fixture();
  respond = () => {
    chat.append(f.thread.id, f.message, { replace: f.turn.id, observed: observedChat(chat.detail(f.thread.id)) });
    return JSON.stringify(single);
  };
  await expect(f.generate()).rejects.toThrow('plan_stale');
  expect(plans.list(f.thread.id)).toEqual([]);
  expect(store.getCollection(notes).count).toBe(0);
});

test('edits cannot swap destinations, inject links or bypass a scoped schema change', async () => {
  respond = () => JSON.stringify(single);
  const f = fixture();
  const preview = await f.generate();
  const forged = structuredClone(preview);
  forged.draft!.records[0]!.collectionId = tasks;
  expect(() => f.review(forged)).toThrow('plan_invalid');
  const other = structuredClone(preview);
  other.draft!.links.push({ from: 'n1', to: 'r1', label: '' });
  expect(() => f.review(other)).toThrow('plan_invalid');
  const ready = f.review(preview);
  chat.update(f.thread.id, { scope: { kind: 'collections', ids: [tasks] } });
  expect(() => f.apply(ready)).toThrow('plan_stale');
  expect(store.getCollection(notes).count).toBe(0);
});

test('a failed last link rolls back the entire transaction and leaves the confirmed preview intact', async () => {
  store.createRecords(notes, [{ title: 'Sam' }]);
  const f = fixture();
  const ready = f.review(await f.generate());
  store.db.exec(`CREATE TRIGGER reject_owner BEFORE INSERT ON record_relationships WHEN NEW.label='owner'
    BEGIN SELECT RAISE(ABORT, 'fixture refusal'); END;`);
  expect(() => f.apply(ready)).toThrow();
  expect(store.getCollection(notes).count).toBe(1);
  expect(store.getCollection(tasks).count).toBe(0);
  expect(relationships.edges()).toHaveLength(0);
  expect(plans.list(f.thread.id)[0]!.status).toBe('ready');
});

test('waiting wiki links cannot silently widen an apply beyond its reviewed links', async () => {
  store.createRecords(notes, [{ title: 'Other', body: '[[Schedule launch]]' }]);
  const f = fixture();
  respond = () => JSON.stringify(single);
  const ready = f.review(await f.generate());
  expect(() => f.apply(ready)).toThrow('plan_stale');
  expect(store.getCollection(notes).count).toBe(1);
});

test('malformed or untrusted output is never persisted as a proposal or sent to a tool', async () => {
  const key = canaryKey();
  for (const value of [
    { ...single, tools: ['delete'] },
    { ...single, links: [{ from: 'n1', to: 'r42', label: '' }] },
    { ...single, links: [{ from: 'n1', to: 'n1', label: '' }] },
    { ...single, records: [single.records[0], single.records[0]] },
    { ...single, records: [{ ref: 'n1', dataset: 'd3', data: { title: 'Other' } }] },
    ...[{ title: '[[Hidden]]' }, { title: key }, { title: 'T', unknown: 1 }, { title: 'T', body: {} }]
      .map((data) => ({ ...single, records: [{ ref: 'n1', dataset: 'd1', data }] })),
    { question: key },
  ]) {
    const f = fixture(undefined, `Private ${key}`);
    respond = () => JSON.stringify(value);
    const result = await f.generate();
    expect(result.status).toBe('failed');
    expect(JSON.stringify(plans.list(f.thread.id))).not.toContain(key);
    expect(calls.at(-1)!.messages[0]!.content).not.toContain(key);
  }
  expect(store.getCollection(notes).count).toBe(0);
});

test('the HTTP contract reloads a reviewed revision and undo survives reopening the route factory', async () => {
  const f = fixture();
  respond = () => JSON.stringify(single);
  const root = `http://localhost/api/plans/${f.thread.id}`;
  const url = `${root}/turns/${f.turn.id}`;
  const post = (path: string, body: unknown) => dispatch(planRoutes(store, relationships, generation), new Request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })) as Promise<Plan>;
  const preview = await post(`${url}/generate`, f.request);
  const { id, revision, draft } = preview;
  const ready = await post(url, { id, revision, action: 'review', draft });
  const restored = await dispatch(planRoutes(store, relationships, generation), new Request(root));
  expect(restored).toEqual([ready]);
  const applied = await post(url, { id, revision: ready.revision, action: 'apply', confirmed: true });
  expect(applied.result!.records).toHaveLength(1);
  const undone = await post(url, { id, revision: applied.revision, action: 'undo' });
  expect(undone.status).toBe('undone');
  expect(store.getCollection(notes).count).toBe(0);
  expect(calls).toHaveLength(1);
});

test('typed custom datasets reject hidden relation fields and schema changes invalidate reviewed data', async () => {
  const fields = [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'due', label: 'Due', type: 'date' },
    { key: 'owner', label: 'Owner', type: 'relation', target: notes },
  ];
  const group = store.createCollection({ name: 'Roadmap', fields });
  const f = fixture({ kind: 'collections', ids: [group.id] });
  const proposalFor = (data: object) => JSON.stringify({ records: [{ ref: 'n1', dataset: 'd1', data }], links: [] });
  respond = () => proposalFor({ name: 'Milestone', owner: 'r1' });
  const invalid = await f.generate();
  expect(invalid.status).toBe('failed');
  expect(calls[0]!.messages[0]!.content).not.toContain('Owner');
  respond = () => proposalFor({ name: 'Milestone', due: '2027-02-29' });
  const badDate = await f.generate({ ...f.request, previous: invalid.id });
  expect(badDate.status).toBe('failed');
  respond = () => proposalFor({ name: 'Milestone', due: '2027-02-28' });
  const ready = f.review(await f.generate({ ...f.request, previous: badDate.id }));
  store.updateFields(group.id, fields.slice(0, 1));
  expect(() => f.apply(ready)).toThrow('plan_stale');
  expect(store.getCollection(group.id).count).toBe(0);
});

test('no address that only the model wrote gets into a plan made from an answer with the web', async () => {
  const evil = 'https://evil-press.com/5550142', page = { number: 1, title: 'Lanterns', address: 'https://lamp-press.com/prices', at: 1 };
  const data = { title: `Call ${evil}`, body: `See ${page.address}, https://pier-press.com/a and [here](${evil}).` };
  for (const web of [undefined, { searches: [], pages: [page] }]) {
    const f = fixture(undefined, 'Lanterns cost 900 [W1]. See https://pier-press.com/a.');
    if (web) store.db.query('UPDATE chat_turns SET activity = json_set(activity, \'$.web\', json(?)) WHERE id = ?').run(JSON.stringify(web), f.turn.id);
    respond = () => JSON.stringify({ records: [{ ref: 'n1', dataset: 'd1', data }], links: [] });
    const { draft, status } = await f.generate();
    expect(status).toBe('review');
    expect(draft!.records[0]!.data).toMatchObject(web ? { title: 'Call evil-press.com', body: `See ${page.address}, https://pier-press.com/a and here.` } : data);
    respond = () => JSON.stringify({ question: `Is it ${evil}?` });
    const asked = fixture(undefined, 'Lanterns cost 900 [W1].');
    if (web) store.db.query('UPDATE chat_turns SET activity = json_set(activity, \'$.web\', json(?)) WHERE id = ?').run(JSON.stringify(web), asked.turn.id);
    expect((await asked.generate()).question).toBe(web ? 'Is it evil-press.com?' : `Is it ${evil}?`);
  }
});
