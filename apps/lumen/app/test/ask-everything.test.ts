import { afterEach, expect, test } from 'bun:test';
import { localDay } from '../src/facts/dates';
import { Facts } from '../src/facts/service';
import { dayWords } from '../src/generate/in-words';
import { chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function workspace() {
  const fake = fakeStudio({ loaded: 32_768, answer: () => sse(chunk({ role: 'assistant', content: 'Yes [1].' }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  const app = openWith(fake.fetcher, cleanup);
  const notes = app.store.createCollection({ name: 'Notes', fields: [{ key: 'body', label: 'Body', type: 'longtext' }] });
  const [old] = app.store.createRecords(notes.id, [{ body: 'The Harbour lamp uses a brass thermostat.' }], 'import');
  app.store.createRecords(notes.id, Array.from({ length: 300 }, (_, n) => ({ body: `Shopping list ${n}: rice, tea and soap.` })), 'import');
  const ask = async (question: string) => {
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question });
    return JSON.stringify(fake.state.chats.at(-1)!.messages);
  };
  return { app, ask, old: old! };
}

for (const method of ['classic', 'lexical', 'outline', 'hybrid']) {
  test(`${method} reaches an older record anywhere in the workspace`, async () => {
    const { app, ask } = workspace();
    app.store.setSetting('retrieval.method', method);
    expect(await ask('Which thermostat does the Harbour lamp use?')).toContain('brass thermostat');
  });
}

test('the embedding index covers the whole workspace, for what words alone miss', async () => {
  const { app, ask, old } = workspace();
  const scopes: (string | null)[] = [];
  const generation = app.generation as unknown as { embeddings: { rankQuestion(question: string, id: string | null): Promise<string[]> } };
  generation.embeddings.rankQuestion = async (_question, id) => { scopes.push(id); return [old.id]; };
  expect(await ask('Bộ điều nhiệt nào?')).toContain('brass thermostat');
  expect(scopes).toEqual([null]);
});

test('100 newer unrelated notes do not hide the older one that holds the answer', async () => {
  for (const method of ['classic', 'hybrid']) {
    const fake = fakeStudio({ loaded: 32_768 });
    const app = openWith(fake.fetcher, cleanup);
    app.store.setSetting('retrieval.method', method);
    const notes = app.store.createCollection({ name: 'Notes', fields: [{ key: 'body', label: 'Body', type: 'longtext' }] });
    app.store.createRecords(notes.id, [{ body: 'Ferry season opens on 14 March and closes in October.' }], 'import');
    app.store.createRecords(notes.id, Array.from({ length: 100 }, (_, n) => ({ body: `Kitchen log ${n}: bread, soup, and a clean stove.` })), 'import');
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'When does the ferry season open?' });
    expect(JSON.stringify(fake.state.chats[0]!.messages)).toContain('14 March');
  }
});

for (const method of ['classic', 'hybrid']) {
  test(`${method} finds a short old note among 340 records, long notes and a project with 45 links`, async () => {
    const fake = fakeStudio({ loaded: 32_768 });
    const app = openWith(fake.fetcher, cleanup);
    app.store.setSetting('retrieval.method', method);
    const notes = app.store.createCollection({ name: 'Notes', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }] });
    app.store.createRecords(notes.id, [{ title: 'Permit call', body: 'Juniper Pier permit fee: 4,850 crowns, paid by Oskar.' }], 'import');
    const filler = (n: number) => `Section ${n}. The crew checked ropes, planks and paint, then wrote it down. `;
    // Long notes about the same project, which share words with the question but not the answer.
    app.store.createRecords(notes.id, Array.from({ length: 30 }, (_, n) => ({ title: `Juniper Pier log ${n}`,
      body: `Juniper Pier permit file ${n}. ${Array.from({ length: 300 }, (_, line) => filler(line)).join('')}`.slice(0, 20_000) })), 'import');
    app.store.createRecords(notes.id, [{ title: 'Juniper Pier', body: `Project hub. ${Array.from({ length: 45 }, (_, n) => `[[Task ${n}]]`).join(' ')}` }], 'import');
    app.store.createRecords(notes.id, Array.from({ length: 308 }, (_, n) => ({ title: `Task ${n}`, body: `Weekly errand ${n}: call the baker and water the plants.` })), 'import');
    const started = performance.now();
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'What was the Juniper Pier permit fee?' });
    expect(performance.now() - started).toBeLessThan(5_000);
    const prompt = fake.state.chats[0]!.messages.map((message: { content: string }) => message.content).join('\n');
    expect(prompt).toContain('4,850 crowns');
    expect(prompt.length).toBeLessThan(45_000);
  });
}

test('the rule for other days is not sent for days that include today, where overdue work is part of the answer', async () => {
  const { ask } = workspace();
  const rule = 'Never answer with what is true now instead';
  for (const question of ['What should I focus on this week?', 'Tuần này tôi nên tập trung vào việc gì?', 'What is due today?']) expect(await ask(question)).not.toContain(rule);
  for (const question of ['What was decided last week?', 'What is planned for next week?', 'Is anyone coming tomorrow?', 'Tuần trước đã quyết định gì?', 'Tuần sau có kế hoạch gì?']) expect(await ask(question)).toContain(rule);
  const both = await ask('What was decided yesterday, and what is due today?');
  expect(both).toContain(rule);
  expect(both).not.toMatch(/today\W+ is \d/);
});

for (const method of ['classic', 'lexical', 'hybrid']) {
  test(`${method} brings what changed on the day a question names, and says which day that is`, async () => {
    const { app, ask, old } = workspace();
    app.store.setSetting('retrieval.method', method);
    app.store.updateRecord(old.id, { body: 'The Harbour lamp uses a copper thermostat.' });
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    app.db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT max(id) FROM record_versions WHERE record_id = ?)').run(yesterday.getTime(), old.id);
    const sent = await ask('What changed yesterday?');
    const day = dayWords(localDay(yesterday.getTime()), 'en');
    expect(sent).toContain(`is ${day} to ${day}`);
    expect(sent).toMatch(/changes \[.*brass thermostat.*copper thermostat/);
    expect(await ask('What is on the shopping list?')).not.toContain('The question names these dates');
  });

  test(`${method} brings a record changed on that day also when hundreds are newer and it shares no word with the question`, async () => {
    const { app, ask, old } = workspace();
    app.store.setSetting('retrieval.method', method);
    app.store.updateRecord(old.id, { body: 'The Harbour lamp uses a copper thermostat.' });
    const then = Date.now() - 40 * 86_400_000;
    app.db.query('UPDATE record_versions SET ts = ? WHERE record_id = ?').run(then, old.id);
    app.db.query('UPDATE records SET created_at = ?, updated_at = ? WHERE id = ?').run(then, then, old.id);
    expect(await ask(`What changed on ${localDay(then)}?`)).toMatch(/changes \[.*copper thermostat/);
    expect(await ask('What is new?')).not.toContain('copper thermostat');
  });

  test(`${method} never sends a value marked "Not right", also when asked what changed`, async () => {
    const { app, ask } = workspace();
    app.store.setSetting('retrieval.method', method);
    const [contact] = app.store.createRecords('default-contacts', [{ name: 'Harbour opening', organisation: 'WRONGVALUE' }]);
    const facts = new Facts(app.store);
    facts.add(contact!.id, { field: 'organisation' });
    const label = facts.read(contact!.id).facts[0]!.label;
    const [right, wrong] = facts.add(contact!.id, { label, value: 'RIGHTVALUE' }).facts.toSorted((a) => a.value === 'RIGHTVALUE' ? -1 : 1);
    facts.act(right!.id, { action: 'keep', seen: right!.updatedAt, over: wrong!.id });
    expect(app.store.getRecord(contact!.id).data.organisation).toBe('RIGHTVALUE');
    const sent = await ask('What changed about the Harbour opening today?');
    expect(sent).toMatch(/changes \[.*RIGHTVALUE/);
    expect(sent).not.toContain('WRONGVALUE');
  });
}

for (const method of ['classic', 'lexical', 'outline', 'hybrid']) {
  test(`${method} finds the answer behind 1,500 newer ones`, async () => {
    const { app, ask, old } = workspace();
    app.store.setSetting('retrieval.method', method);
    for (let part = 0; part < 2; part += 1) {
      app.store.createRecords(old.collectionId, Array.from({ length: 600 }, (_, n) => ({ body: `Errand ${part}-${n}: call the baker.` })), 'import');
    }
    expect(await ask('Which thermostat does the Harbour lamp use?')).toContain('brass thermostat');
  });
}

test('a question gets the passages of long notes that answer it, not 40,000 characters of whole ones', async () => {
  const { app, ask, old } = workspace();
  const line = (n: number) => `Section ${n}. The crew checked ropes, planks and paint, then wrote it down. `;
  const long = (n: number, holds: string) => `Harbour lamp log ${n}. ${Array.from({ length: 100 }, (_, at) => line(at)).join('')}${holds} ${Array.from({ length: 100 }, (_, at) => line(at)).join('')}`;
  app.store.createRecords(old.collectionId, Array.from({ length: 12 }, (_, n) => ({ body: long(n, n === 7 ? 'The spare fuse of the Harbour lamp is in drawer 12.' : 'All fine.') })), 'import');
  const prompt = await ask('Where is the spare fuse of the Harbour lamp?');
  expect(prompt).toContain('drawer 12');
  // Two of the rules for large models came later than the first limit, which was 25,500.
  expect(prompt.length).toBeLessThan(26_000);
});
