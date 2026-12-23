// The organization a question names is read first, whatever it is to the person, and its parts do not come before it.
import { afterEach, expect, test } from 'bun:test';
import { Facts } from '../src/facts/service';
import { chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function workspace(method: string, parts: string[], more = 0) {
  const fake = fakeStudio({ loaded: 8_192, answer: () => sse(chunk({ role: 'assistant', content: 'Yes [1].' }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  const app = openWith(fake.fetcher, cleanup);
  app.store.setSetting('retrieval.method', method);
  const { organizations } = app.mind.profiles;
  const make = (name: string, data: object) => organizations.create({ name, status: 'active', ...data }).id;
  const studio = make('Fernlight Studio', { role: 'Makes lamps' });
  const client = make('Alder Books', { relationship: 'client', other_names: 'Nhà sách Trăn', role: 'Sells atlases', goals: 'Open a shop in Đà Lạt', about: 'Printed the first atlas of the coast. '.repeat(6) });
  for (const name of parts) make(name, { relationship: 'client', parent: client });
  const facts = new Facts(app.store);
  for (const value of ['26', '62']) facts.add(client, { label: 'Number of employees', value });
  const { id: notes } = app.store.createCollection({ name: 'Notes', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }] });
  app.store.createRecords(notes, [{ title: 'Atlas cover', body: 'Alder Books gets the cover on 5 February 2027.' },
    ...Array.from({ length: more }, (_, n) => ({ title: `Alder errand ${n}`, body: `People of Alder work on errand ${n}. ${'Rice, tea and soap were bought. '.repeat(20)}` }))], 'user');
  /** The names of the records sent, in their order. */
  const ask = async (question: string, scope: object = {}) => {
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, ...scope });
    const sent = (fake.state.chats.at(-1)!.messages as { content: string }[]).at(-1)!.content.split('\n').filter((line) => /^\[\d+\] /.test(line));
    return Object.assign(sent.map((line) => /"(?:name|title)":"([^"]+)"/.exec(line)?.[1]), { first: sent[0]! });
  };
  return { app, ask, studio, client };
}
const QUESTIONS = ['How many people work at Alder Books?', 'Có bao nhiêu người làm việc ở Alder Books?', 'アルダー: Alder Books の従業員は何人ですか？', 'How many people work at nhà sách Trăn?'];

for (const method of ['classic', 'hybrid']) {
  test(`${method}: a client the question names comes first with its facts, and its part after what else matches`, async () => {
    const { ask } = workspace(method, ['Alder Export']);
    for (const question of QUESTIONS) {
      const names = await ask(question);
      expect([question, names[0]]).toEqual([question, 'Alder Books']);
      expect(names.first).toContain('"62"');
      expect(names.first).toContain('"26"');
      if (question.includes('Alder Books') && names.includes('Alder Export')) expect(names.indexOf('Atlas cover')).toBeLessThan(names.indexOf('Alder Export'));
    }
  });

  test(`${method}: also among many parts and records with a word of its name, and where the person narrowed the question`, async () => {
    const { ask, client, app } = workspace(method, Array.from({ length: 14 }, (_, n) => `Alder ${n}`), 40);
    const all = app.store.listRecords(app.store.getRecord(client).collectionId, { limit: 50 }).records.map(({ id }) => id);
    for (const question of QUESTIONS) for (const scope of [{}, { collectionIds: [app.store.getRecord(client).collectionId] }, { recordIds: all.toReversed() }]) {
      const names = await ask(question, scope);
      expect([question, names[0]]).toEqual([question, 'Alder Books']);
      expect(names.first).toContain('"62"');
    }
  });

  test(`${method}: a part that is named itself comes first, and records of the person's own stay readable beside a client`, async () => {
    const { ask } = workspace(method, ['Alder Export']);
    expect((await ask('What does Alder Export do?'))[0]).toBe('Alder Export');
    expect(new Set((await ask('Alder Export trực thuộc Alder Books từ khi nào?')).slice(0, 2))).toEqual(new Set(['Alder Export', 'Alder Books']));
    expect(new Set((await ask('Does Fernlight Studio work with Alder Books?')).slice(0, 2))).toEqual(new Set(['Fernlight Studio', 'Alder Books']));
    if (method === 'classic') expect(await ask('Which of my own organizations work with Alder Books?')).toContain('Fernlight Studio');
    // Without any name nothing is put first or last.
    expect(await ask('Who sells atlases?')).toContain('Alder Books');
  });
}
