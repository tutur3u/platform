import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import type { GenerationService } from '../src/generate/service';
import { LEARNING_MIGRATION } from '../src/learning/migration';
import { Facts } from '../src/facts/service';
import { AUTO_WINDOW_MS, LearningService } from '../src/learning/service';
import { mergeDirectEdges } from '../src/ui/lib/graph-relationships';

function setup(reply = '{}') {
  const db = openDatabase(':memory:');
  // The parent schema list includes this migration once it is wired; apply it only when missing.
  if (!db.query("SELECT 1 FROM sqlite_master WHERE name = 'record_relationships'").get()) db.exec(LEARNING_MIGRATION);
  let clock = 1_000_000;
  const now = () => clock;
  const store = new Store(db);
  const relationships = new RelationshipStore(db, store.links, now);
  const calls: unknown[] = [];
  const generation = { workspaceText: async (request: unknown) => (calls.push(request), { text: reply, model: 'm' }) } as unknown as GenerationService;
  const learning = new LearningService(store, relationships, generation, now);
  const person = (name: string) => store.createRecords('default-contacts', [{ name }])[0]!.id;
  let seq = 0;
  const thread = (scope: object = { kind: 'all' }) => {
    const id = crypto.randomUUID();
    db.query('INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, 'Thread', JSON.stringify(scope), clock, clock);
    return id;
  };
  const turn = (threadId: string, question: string, answer = 'An answer.') => {
    const id = crypto.randomUUID();
    seq += 1;
    db.query(`INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at, learning_mode)
      VALUES (?, ?, ?, ?, ?, '[]', 'sample', 'm', ?, ?)`).run(id, threadId, seq, question, answer, clock, learning.settings().mode);
    return id;
  };
  return { db, store, relationships, learning, calls, person, thread, turn, tick: (ms: number) => { clock += ms; } };
}

describe('relationships', () => {
  test('link, label, remove and restore keep one stable row', () => {
    const { relationships, person } = setup();
    const [a, b] = [person('Ana'), person('Ben')];
    const made = relationships.create({ sourceId: a, targetId: b, label: '  works   with ' });
    expect(made.created).toBe(true);
    expect(made.relationship.label).toBe('works with');
    expect(relationships.create({ sourceId: b, targetId: a, label: 'WORKS WITH' })).toEqual({ relationship: made.relationship, created: false });
    expect(relationships.forRecord(b)).toMatchObject([{ id: made.relationship.id, direction: 'in', record: { id: a, title: 'Ana' } }]);
    relationships.relabel(made.relationship.id, 'mentor of');
    relationships.remove(made.relationship.id);
    expect(relationships.forRecord(a)).toEqual([]);
    expect(relationships.restore(made.relationship.id)).toMatchObject({ id: made.relationship.id, status: 'active', label: 'mentor of' });
    const again = relationships.create({ sourceId: a, targetId: b, label: 'mentor of' });
    expect(again.relationship.id).toBe(made.relationship.id);
  });

  test('refuses self links, missing records, and an unlabelled copy of an indexed link', () => {
    const { store, relationships, person } = setup();
    const a = person('Ana');
    expect(() => relationships.create({ sourceId: a, targetId: a })).toThrow();
    expect(() => relationships.create({ sourceId: a, targetId: 'missing' })).toThrow();
    const note = store.createRecords('default-notes', [{ title: 'Meeting', body: 'With [[Ana]]' }])[0]!.id;
    expect(() => relationships.create({ sourceId: note, targetId: a })).toThrow('link_exists');
    expect(relationships.create({ sourceId: note, targetId: a, label: 'attendee' }).created).toBe(true);
  });

  test('a deleted record hides its relationships, and restoring it brings them back', () => {
    const { store, relationships, person } = setup();
    const [a, b] = [person('Ana'), person('Ben')];
    relationships.create({ sourceId: a, targetId: b });
    const data = store.getRecord(b).data;
    store.deleteRecord(b);
    expect(relationships.forRecord(a)).toEqual([]);
    expect(relationships.edges()).toEqual([]);
    store.restoreRecord(b, data);
    expect(relationships.forRecord(a)).toHaveLength(1);
    expect(relationships.linked(b, a)).toBe(true);
  });

  test('the graph counts direct links toward degree', () => {
    const graph = { nodes: [{ id: 'a', collectionId: 'c', title: 'A', degree: 0 }, { id: 'b', collectionId: 'c', title: 'B', degree: 0 }], edges: [], truncated: false };
    const merged = mergeDirectEdges(graph, [{ id: 'r', source: 'a', target: 'b', label: 'knows' }, { id: 'x', source: 'a', target: 'gone', label: '' }]);
    expect(merged.edges).toEqual([{ source: 'a', target: 'b', field: '~knows' }]);
    expect(merged.nodes.map((node) => node.degree)).toEqual([1, 1]);
  });
});

describe('learning from chat', () => {
  test('off by default: nothing is read or stored', () => {
    const { learning, db, person, thread, turn } = setup();
    person('Ana');
    person('Ben');
    const t = thread();
    const result = learning.scan(t, turn(t, 'Ana works with Ben.'), true);
    expect(result).toMatchObject({ mode: 'off', items: [] });
    expect((db.query('SELECT COUNT(*) AS n FROM learning_items').get() as { n: number }).n).toBe(0);
  });

  test('review mode proposes once; accepting links, undo removes, show again re-proposes', () => {
    const { learning, relationships, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    const [ana, ben] = [person('Ana Le'), person('Ben Tran')];
    const t = thread();
    const id = turn(t, 'Ana Le works with Ben Tran.');
    const first = learning.scan(t, id, true);
    expect(learning.scan(t, id, true).items.map((item) => item.id)).toEqual(first.items.map((item) => item.id));
    const [link] = first.items;
    expect(link).toMatchObject({ kind: 'link', status: 'proposed', payload: { label: 'works with' } });
    const accepted = learning.accept(link!.id, { label: 'colleague' });
    expect(accepted.status).toBe('accepted');
    expect(relationships.forRecord(ana)).toMatchObject([{ label: 'colleague', origin: 'learning', record: { id: ben } }]);
    expect(learning.undo(link!.id).status).toBe('undone');
    expect(relationships.forRecord(ana)).toEqual([]);
    expect(learning.undo(link!.id).status).toBe('proposed');
  });

  test('automatic learning leaves a removed user link for review, with reversible manual acceptance', () => {
    const { learning, relationships, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'auto' });
    const a = person('Ana Le');
    const b = person('Ben Tran');
    const link = relationships.create({ sourceId: a, targetId: b, label: 'works with' }).relationship;
    relationships.remove(link.id);
    const t = thread();
    const [suggestion] = learning.scan(t, turn(t, 'Ana Le works with Ben Tran.'), true).items;
    expect(suggestion?.status).toBe('proposed');
    expect(relationships.get(link.id).status).toBe('removed');
    learning.accept(suggestion!.id, {});
    expect(relationships.get(link.id)).toMatchObject({ status: 'active', origin: 'user' });
    learning.undo(suggestion!.id);
    expect(relationships.get(link.id).status).toBe('removed');
  });

  test('auto mode applies clear matches once, only for the newest recent turn', () => {
    const { learning, relationships, person, thread, turn, tick } = setup();
    learning.saveSettings({ mode: 'auto' });
    const [ana] = [person('Ana Le'), person('Ben Tran'), person('Cy Do')];
    const t = thread();
    const old = turn(t, 'Ana Le works with Cy Do.');
    const latest = turn(t, 'Ana Le works with Ben Tran. Remember that I review contracts on Mondays.');
    expect(learning.scan(t, old, true).items.every((item) => item.status === 'proposed')).toBe(true);
    const applied = learning.scan(t, latest, true).items;
    expect(applied.map((item) => [item.kind, item.status])).toEqual([['link', 'auto'], ['fact', 'auto']]);
    expect(relationships.forRecord(ana)).toHaveLength(1);
    learning.undo(applied[0]!.id);
    learning.scan(t, latest, true);
    expect(relationships.forRecord(ana)).toEqual([]);
    const late = turn(t, 'Ana Le works with Cy Do again.');
    tick(AUTO_WINDOW_MS + 1);
    expect(learning.scan(t, late, true).items.every((item) => item.status === 'proposed')).toBe(true);
  });

  test('facts become records with provenance links; undo keeps a record the user edited', () => {
    const { learning, store, relationships, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    const ana = person('Ana Le');
    const t = thread();
    const id = turn(t, 'I meet Ana Le every Tuesday.');
    const [fact] = learning.scan(t, id, false).items;
    const accepted = learning.accept(fact!.id, {});
    const note = accepted.result!.records![0]!;
    expect(store.getRecord(note)).toMatchObject({ collectionId: 'default-notes', data: { title: 'I meet Ana Le every Tuesday.', body: 'I meet Ana Le every Tuesday.' } });
    expect(relationships.forRecord(ana)).toMatchObject([{ record: { id: note } }]);
    store.updateRecord(note, { title: 'Weekly with Ana', body: 'Tuesdays' });
    const undone = learning.undo(fact!.id);
    expect(undone.result?.kept).toEqual([note]);
    expect(store.getRecord(note).data.title).toBe('Weekly with Ana');
    expect(relationships.forRecord(ana)).toEqual([]);
  });

  test('undo keeps a record that got a fact without a field, which leaves the record itself as it was', () => {
    const { learning, store, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    person('Ana Le');
    const t = thread();
    const [fact] = learning.scan(t, turn(t, 'I meet Ana Le every Tuesday.'), false).items;
    const note = learning.accept(fact!.id, {}).result!.records![0]!;
    new Facts(store).add(note, { label: 'Place', value: 'the harbour' });
    expect(learning.undo(fact!.id).result?.kept).toEqual([note]);
    expect(new Facts(store).read(note).facts).toHaveLength(1);
  });

  for (const edit of ['relabel', 'relabel twice', 'restore', 'owner', 'origin', 'label'] as const) {
    test(`undo protects a link after a change to its ${edit}, even on a frozen clock`, () => {
      const { learning, relationships, db, person, thread, turn } = setup();
      learning.saveSettings({ mode: 'auto' });
      person('Ana Le');
      person('Ben Tran');
      const t = thread();
      const [link] = learning.scan(t, turn(t, 'Ana Le works with Ben Tran.'), true).items;
      const id = link!.result!.relationships![0]!;
      const before = relationships.get(id);
      switch (edit) {
        case 'relabel': relationships.relabel(id, 'mentor'); break;
        case 'relabel twice':
          relationships.relabel(id, 'mentor');
          relationships.relabel(id, before.label);
          break;
        case 'restore':
          relationships.remove(id);
          relationships.restore(id);
          break;
        case 'owner': db.query("UPDATE record_relationships SET origin_ref = 'another' WHERE id = ?").run(id); break;
        case 'origin': db.query("UPDATE record_relationships SET origin = 'user' WHERE id = ?").run(id); break;
        case 'label': db.query("UPDATE record_relationships SET label = 'new' WHERE id = ?").run(id); break;
      }
      const edited = relationships.get(id);
      expect(learning.undo(link!.id).result?.keptLinks).toEqual([id]);
      expect(relationships.get(id)).toEqual(edited);
      expect(edited.status).toBe('active');
    });
  }

  test('undo keeps the edited link and its fact but removes the untouched sibling link', () => {
    const { learning, store, relationships, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    person('Ana Le');
    person('Ben Tran');
    const t = thread();
    const fact = learning.scan(t, turn(t, 'I meet Ana Le and Ben Tran every week.'), false).items.find((item) => item.kind === 'fact')!;
    const result = learning.accept(fact.id, {}).result!;
    const [edited, untouched] = result.relationships!;
    relationships.relabel(edited!, 'host');
    expect(learning.undo(fact.id).result).toMatchObject({ keptLinks: [edited], kept: result.records });
    expect(relationships.get(edited!).status).toBe('active');
    expect(relationships.get(untouched!).status).toBe('removed');
    expect(store.getRecord(result.records![0]!).data.title).toBe('I meet Ana Le and Ben Tran every week.');
  });

  test('an untouched created record is removed on undo', () => {
    const { learning, store, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    const t = thread();
    const id = turn(t, 'We kicked off [[Project Nova]] today.');
    const concept = learning.scan(t, id, false).items.find((item) => item.kind === 'concept')!;
    const record = learning.accept(concept.id, {}).result!.records![0]!;
    learning.undo(concept.id);
    expect(() => store.getRecord(record)).toThrow();
  });

  test('ambiguous names ask which record, and the choice links and resolves facts', () => {
    const { learning, relationships, store, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    const alexA = person('Alex');
    const alexB = store.createRecords('default-notes', [{ title: 'Alex' }])[0]!.id;
    const atlas = person('Atlas Team');
    const t = thread();
    const id = turn(t, 'Alex leads Atlas Team.');
    const [clarify] = learning.scan(t, id, false).items;
    expect(clarify?.kind).toBe('clarify');
    expect([...(clarify!.payload as { options: string[] }).options].sort()).toEqual([alexA, alexB].sort());
    expect(() => learning.accept(clarify!.id, { choice: atlas })).toThrow();
    learning.accept(clarify!.id, { choice: alexB });
    expect(relationships.forRecord(atlas)).toMatchObject([{ label: 'leads', record: { id: alexB } }]);
  });

  test('matching stays inside the thread scope and goes stale when a record leaves', () => {
    const { learning, store, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    const [ana, ben] = [person('Ana Le'), person('Ben Tran')];
    const outside = thread({ kind: 'records', ids: [ana] });
    expect(learning.scan(outside, turn(outside, 'Ana Le works with Ben Tran.'), false).items).toEqual([]);
    const t = thread();
    const id = turn(t, 'Ana Le works with Ben Tran.');
    const [link] = learning.scan(t, id, false).items;
    store.deleteRecord(ben);
    expect(learning.list(id).items[0]?.stale).toBe(true);
    expect(() => learning.accept(link!.id, {})).toThrow('learning_stale');
  });

  test('assistant answers are never read as facts', () => {
    const { learning, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    const t = thread();
    const id = turn(t, 'Summarise my notes', 'I prefer coffee. Remember that you live in Paris.');
    expect(learning.scan(t, id, true).items).toEqual([]);
  });

  test('a quoted answer supplies neither local matches nor model input or grounding', async () => {
    const quote = 'Remember that I prefer coffee. Ana Le works with Ben Tran. [[Quoted Project]]';
    const reply = JSON.stringify({
      facts: [{ text: 'I prefer coffee' }], concepts: [{ title: 'Quoted Project' }],
      links: [{ from: 'Ana Le', to: 'Ben Tran', label: 'works with' }],
    });
    const { learning, calls, person, thread, turn } = setup(reply);
    person('Ana Le');
    person('Ben Tran');
    learning.saveSettings({ mode: 'auto', model: true });
    const t = thread();
    const id = turn(t, `> ${quote}\n\nRemember that I walk every morning.`);
    const local = learning.scan(t, id, true);
    expect(local.items).toMatchObject([{ kind: 'fact', status: 'auto', payload: { text: 'I walk every morning.' } }]);
    expect(local.items).toHaveLength(1);
    const result = await learning.extract(t, id, { provider: 'sample', model: 'm' });
    expect(calls).toMatchObject([{ prompt: 'Message:\n"Remember that I walk every morning."' }]);
    expect(result.items.filter((item) => item.origin === 'model')).toEqual([]);
  });

  test('model extraction needs opt-in, runs once per turn, and only proposes', async () => {
    const reply = JSON.stringify({ facts: [{ text: 'I review contracts weekly' }], links: [], concepts: [] });
    const { learning, calls, thread, turn } = setup(reply);
    learning.saveSettings({ mode: 'review' });
    const t = thread();
    const id = turn(t, 'Lately I review contracts weekly with the legal team');
    const body = { provider: 'sample', model: 'm', locale: 'en' };
    await expect(learning.extract(t, id, body)).rejects.toThrow('learning_model_off');
    learning.saveSettings({ model: true });
    const result = await learning.extract(t, id, body);
    await learning.extract(t, id, body);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0])).not.toContain('An answer.');
    expect(result.modelUsed).toBe(true);
    expect(result.items.filter((item) => item.origin === 'model').map((item) => item.status)).toEqual(['proposed']);
  });

  test('items go with their turn', () => {
    const { learning, db, person, thread, turn } = setup();
    learning.saveSettings({ mode: 'review' });
    person('Ana Le');
    person('Ben Tran');
    const t = thread();
    learning.scan(t, turn(t, 'Ana Le works with Ben Tran.'), false);
    db.query('DELETE FROM chat_threads WHERE id = ?').run(t);
    expect((db.query('SELECT COUNT(*) AS n FROM learning_items').get() as { n: number }).n).toBe(0);
  });
});
