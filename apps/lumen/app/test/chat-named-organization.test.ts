// The organization a question names is read first in a chat too: as the first question and as a follow-up, by any model.
import { afterEach, expect, test } from 'bun:test';
import { Facts } from '../src/facts/service';
import { ORGANIZATIONS } from '../src/profile/types';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SMALL = { tokens: 8_192, chars: 14_000, reply: 2_048, bytes: 3_300_000_000 };

/** An invented lamp maker with a client, parts of that client, and errands that share a word with their names. */
function workspace(method: string, parts = ['Alder Export', 'Alder Bindery', 'Alder Paper'], errands = 60, more = '') {
  const own = talk(cleanup, SMALL);
  const { store } = own.app;
  store.setSetting('retrieval.method', method);
  const { organizations } = own.app.mind.profiles;
  organizations.create({ name: 'Fernlight Studio', status: 'active' });
  const client = organizations.create({ name: 'Alder Books', status: 'active', relationship: 'client', other_names: 'Nhà sách Trăn', role: 'Sells atlases', about: 'Printed the first atlas of the coast. '.repeat(6) }).id;
  for (const name of parts) organizations.create({ name, status: 'active', relationship: 'client', parent: client });
  new Facts(store).add(client, { label: 'Number of employees', value: '62' });
  const field = (key: string, label: string) => ({ key, label, type: 'longtext' as const });
  const notes = store.createCollection({ name: 'Notes', fields: [{ key: 'title', label: 'Title', type: 'text' }, field('body', 'Body')] }).id;
  store.createRecords(notes, [{ title: 'Atlas cover', body: 'Alder Books gets the cover on 5 February 2027.' }, { title: 'Harbour lanterns', body: 'Violet glass for the harbour evening.' },
    ...Array.from({ length: errands }, (_, n) => ({ title: `Errand ${n}`, body: `Errand ${n} is done. ${more} ${'Rice, tea and soap were bought. '.repeat(20)}` }))], 'user');
  return { ...own, client, notes };
}
/** The names of the records in a message, in their order. */
const names = (message: string) => message.split('\n').filter((line) => /^\[\d+\] ?\(/.test(line)).map((line) => /"(?:name|title)":"([^"]+)"/.exec(line)?.[1]);

for (const method of ['classic', 'hybrid']) for (const provider of ['cloud', 'local']) {
  test(`${method}, ${provider}: the organization a question names comes first, as the first question and as a follow-up, and its parts last`, async () => {
    for (const question of ['How many people work at Alder Books?', 'Có bao nhiêu người làm việc ở Alder Books?']) for (const before of [[], ['What is planned for the harbour lanterns?']]) {
      const { open, ask } = workspace(method);
      const chat = open();
      for (const earlier of before) await ask(chat, earlier, (input) => `Violet glass [${numberIn(input, 'Harbour lanterns')}].`, { provider });
      const { last, input } = await ask(chat, question, 'Sixty-two.', { provider });
      const sent = names(last);
      const whole = input.messages.flatMap(({ content }) => content.split('\n')).filter((line) => /^\[\d+\] ?\(.*?"(?:name|title)":"Alder Books"/.test(line));
      // Sent once, with its facts. A growing conversation that was given it with the question before does not get it again.
      expect([question, before.length, whole.length]).toEqual([question, before.length, 1]);
      expect(whole[0]).toContain('62');
      const held = method === 'classic' && provider === 'cloud' && before.length > 0;
      expect([question, before.length, sent.indexOf('Alder Books')]).toEqual([question, before.length, held ? -1 : 0]);
      const parts = sent.flatMap((name, at) => ['Alder Export', 'Alder Bindery', 'Alder Paper'].includes(name!) ? [at] : []);
      if (sent.includes('Atlas cover') && parts.length) expect(sent.indexOf('Atlas cover')).toBeLessThan(Math.min(...parts));
    }
  });

  test(`${method}, ${provider}: after a question about a part, the whole that a follow-up names is there with its facts`, async () => {
    const { open, ask } = workspace(method);
    const chat = open();
    await ask(chat, 'What does Alder Export do?', (input) => `It exports [${numberIn(input, '"name":"Alder Export"')}].`, { provider });
    const { all } = await ask(chat, 'And how many people work at Alder Books?', 'Sixty-two.', { provider });
    expect(all).toContain('62');
  });
}

for (const provider of ['cloud', 'local']) for (const narrowed of [false, true]) {
  test(`${provider}${narrowed ? ', in a chat about one dataset' : ''}: a follow-up finds the organization it names among many parts and records with a word of its name`, async () => {
    for (const question of ['How many people work at Alder Books?', 'Có bao nhiêu người làm việc ở Alder Books?', 'アルダー: Alder Books の従業員は何人ですか？', 'How many people work at nhà sách Trăn?']) {
      const { open, ask } = workspace('hybrid', Array.from({ length: 40 }, (_, n) => `Alder ${n}`), 40, 'People of Alder work on it.');
      const chat = open(narrowed ? { kind: 'collections', ids: [ORGANIZATIONS] } : undefined);
      await ask(chat, narrowed ? 'What does Alder 3 do?' : 'What is planned for the harbour lanterns?', 'Not much.', { provider });
      const { input, last } = await ask(chat, question, 'Sixty-two.', { provider });
      const whole = input.messages.flatMap(({ content }) => content.split('\n')).filter((line) => /^\[\d+\].*?"(?:name|title)":"Alder Books"/.test(line));
      expect([question, whole.length, whole[0]?.includes('62')]).toEqual([question, 1, true]);
      if (last.includes(whole[0]!)) expect([question, names(last)[0]]).toEqual([question, 'Alder Books']);
    }
  });
}

for (const method of ['classic', 'hybrid']) {
  test(`${method}: what a follow-up finds through the conversation comes before the parts of the organization it names`, async () => {
    const { open, ask } = workspace(method, undefined, 6);
    const chat = open();
    await ask(chat, 'What is planned for the harbour lanterns?', (input) => `Violet glass [${numberIn(input, 'Harbour lanterns')}].`);
    const sent = names((await ask(chat, 'What changed at Alder Books this week?', 'Its cover.')).last);
    expect(sent[0]).toBe('Alder Books');
    // The three best matches lead, whatever they are.
    const rest = sent.slice(3).map((name) => /^Alder (Export|Bindery|Paper)$/.test(name!));
    expect(rest.filter(Boolean).length).toBeGreaterThan(1);
    expect(rest).toEqual(rest.toSorted((a, b) => Number(a) - Number(b)));
  });
}

test('in a chat about some datasets, a follow-up that names an organization outside them brings neither its record nor its name', async () => {
  const { app, open, ask, client } = workspace('hybrid');
  const jobs = app.store.createCollection({ name: 'Jobs', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'whose', label: 'Whose', type: 'relation', target: ORGANIZATIONS }] }).id;
  const [attic] = app.store.createRecords(jobs, [{ title: 'Attic lamps', whose: client }, ...Array.from({ length: 60 }, (_, n) => ({ title: `Crate ${n} stands in the yard` }))], 'user').map(({ id }) => id) as [string];
  const chat = open({ kind: 'collections', ids: [jobs] });
  const page = { kind: 'record' as const, id: attic };
  const one = await ask(chat, 'What stands in crate 3?', 'A crate.', { page });
  expect(one.all).toContain('Attic lamps');
  expect(one.all).not.toContain('Alder');
  const two = await ask(chat, 'What does Alder Books do in crate 4?', 'Nothing.', { page });
  // The question holds the name itself; every record line must do without it.
  const lines = two.input.messages.flatMap(({ content }) => content.split('\n')).filter((line) => /^\[\d+\] ?\(/.test(line));
  expect(lines.some((line) => line.includes('Attic lamps'))).toBe(true);
  expect(lines.filter((line) => line.includes('Alder'))).toEqual([]);
  expect(two.all).not.toContain('Sells atlases');
});
