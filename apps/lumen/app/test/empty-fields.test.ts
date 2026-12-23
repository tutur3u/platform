// No model gets empty fields. When it is asked for one, Lumen says that it is empty.
import { afterEach, expect, test } from 'bun:test';
import { Facts } from '../src/facts/service';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const ROOM = { tokens: 32_768, chars: 40_000, reply: 8_192 };
const text = (key: string, label: string) => ({ key, label, type: 'text' as const });

function contacts(bytes = 3_000_000_000, labels = ['Email', 'Phone', 'Birthday']) {
  const at = talk(cleanup, { ...ROOM, bytes });
  const { store } = at.app;
  const boats = store.createCollection({ name: 'Boats', fields: [text('name', 'Name')] }).id;
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('mail', labels[0]!), text('line', labels[1]!), text('born', labels[2]!), { key: 'boat', label: 'Boat', type: 'relation', target: boats }] }).id;
  const add = (data: Record<string, string>) => store.createRecords(people, [data], 'user')[0]!.id;
  const chat = at.open();
  const looked = async (question: string, provider = 'local') => {
    const { last } = await at.ask(chat, question, 'Yes.', { provider });
    return { last, above: /\nLooked up by Lumen: (nothing is recorded .*)\n\nQuestion: /.exec(last)?.[1], line: /\nQuestion: .*\nLooked up by Lumen for this question: (nothing is recorded .*)\n\nAnswer in the language/.exec(last)?.[1], number: (name: string) => /^\[(\d+)\]/.exec(last.split('\n').find((line) => line.startsWith('[') && line.includes(`"name":"${name}"`))!)![1] };
  };
  return { ...at, add, looked, people, boats };
}

test('a field that is asked for and empty is named, in both languages, and one that is there is not', async () => {
  for (const labels of [['Email', 'Phone', 'Birthday'], ['Thư điện tử', 'Số điện thoại', 'Ngày sinh']]) {
    const { add, looked } = contacts(undefined, labels);
    add({ name: 'Ilka Brandvold', mail: 'ilka@example.test' });
    add({ name: 'Tove Halden', line: '0700 555 131' });
    for (const question of ['What is the phone number of Ilka Brandvold?', 'Số điện thoại của Ilka Brandvold là gì?']) {
      const { above, line, number } = await looked(question);
      expect(above).toBeUndefined();
      expect(line).toBe(`nothing is recorded for ${JSON.stringify(labels[1])} in [${number('Ilka Brandvold')}].`);
    }
    expect((await looked('When was Ilka Brandvold born?')).line).toContain(JSON.stringify(labels[2]));
    expect((await looked('What is the e-mail of Ilka Brandvold?')).line).toBeUndefined();
    // Nobody asked for a field.
    for (const question of ['Who is Ilka Brandvold?', 'Ilka Brandvold là ai?']) expect((await looked(question)).last).not.toMatch(/nothing is recorded for|null/);
  }
});

test('asked what is missing, it names every empty field, and without a name it says which records lack one', async () => {
  const { add, looked } = contacts();
  add({ name: 'Ilka Brandvold', mail: 'ilka@example.test' });
  add({ name: 'Tove Halden', line: '0700 555 131' });
  for (const question of ['Which details are missing for Ilka Brandvold?', 'Ilka Brandvold còn thiếu thông tin nào?']) {
    const { line, number } = await looked(question);
    expect(line).toBe(`nothing is recorded for ${['Phone', 'Birthday', 'Boat'].map((label) => `"${label}" in [${number('Ilka Brandvold')}]`).join(', for ')}.`);
  }
  // Without a name it stands above the question, and only there.
  for (const question of ['Who has no phone number?', 'Ai chưa có số điện thoại?']) {
    const { above, line, number } = await looked(question);
    expect(above).toBe(`nothing is recorded for "Phone" in [${number('Ilka Brandvold')}].`);
    expect(line).toBeUndefined();
  }
});

test('a link that this chat may not follow is not called empty, and a deleted record is not spoken of', async () => {
  const { app, add, ask, open, looked, people, boats } = contacts();
  const [boat] = app.store.createRecords(boats, [{ name: 'Amber Oar' }], 'user').map(({ id }) => id);
  const ilka = add({ name: 'Ilka Brandvold', boat: boat! });
  const { last } = await ask(open({ kind: 'records', ids: [ilka] }), 'Which details are missing for Ilka Brandvold?', 'Yes.', { provider: 'local' });
  expect(last).toContain('nothing is recorded for "Email"');
  expect(last).not.toMatch(/"Boat" in|Amber Oar/);
  app.store.deleteRecord(ilka);
  expect((await looked('What is the phone number of Ilka Brandvold?')).last).not.toContain('nothing is recorded for');
  expect(app.store.getCollection(people).fields).toHaveLength(5);
});

test('a cloud model and a large one here get the same line and no empty fields', async () => {
  for (const provider of ['cloud', 'local']) {
    const { add, looked } = contacts(20_000_000_000);
    add({ name: 'Ilka Brandvold' });
    const { last, line } = await looked('What is the phone number of Ilka Brandvold?', provider);
    expect(line).toMatch(/^nothing is recorded for "Phone" in \[\d+\]\.$/);
    expect(last).not.toMatch(/null|"(?:mail|line|born)":/);
  }
});

test('an e-mail address or the address of a page is not the address of a home', async () => {
  const { add, looked } = contacts(undefined, ['Email', 'Website', 'Address']);
  add({ name: 'Ilka Brandvold', mail: 'ilka@example.test' });
  for (const question of ["What is Ilka Brandvold's email address?", "What is Ilka Brandvold's e-mail address?", 'Địa chỉ email của Ilka Brandvold là gì?']) expect((await looked(question)).line).toBeUndefined();
  for (const question of ["What is Ilka Brandvold's web address?", 'Địa chỉ web của Ilka Brandvold là gì?']) expect((await looked(question)).line).toMatch(/^nothing is recorded for "Website" in \[\d+\]\.$/);
  for (const question of ["What is Ilka Brandvold's address?", 'Địa chỉ của Ilka Brandvold là gì?', 'Where does Ilka Brandvold live?']) expect((await looked(question)).line).toMatch(/^nothing is recorded for "Address" in \[\d+\]\.$/);
});

test('a list of empty fields that is cut says so, and for a named record it is long', async () => {
  const at = contacts();
  const wide = (name: string, count: number) => at.app.store.createCollection({ name, fields: [text('name', 'Name'), ...Array.from({ length: count }, (_, n) => text(`part_${n}`, `Part ${n}`))] }).id;
  at.app.store.createRecords(wide('Engines', 10), [{ name: 'Ilka Brandvold' }], 'user');
  const all = (await at.looked('Which details are missing for Ilka Brandvold?')).line!;
  for (let n = 0; n < 10; n += 1) expect(all).toContain(`"Part ${n}"`);
  expect(all).not.toContain('not named here');
  expect((await at.looked('Which details are missing?')).above).toMatch(/"Part 5" in \[\d+\], and for 4 more fields not named here\.$/);
  at.app.store.createRecords(wide('Presses', 25), [{ name: 'Tove Halden' }], 'user');
  expect((await at.looked('Which details are missing for Tove Halden?')).line).toMatch(/"Part 23" in \[\d+\], and for 1 more field not named here\.$/);
});

test('a field that the record has a fact for is not called empty: one that was ended, and one a person added', async () => {
  const { app, add, looked } = contacts();
  const facts = new Facts(app.store);
  const ilka = add({ name: 'Ilka Brandvold', line: '0700 555 131' });
  const { id, updatedAt } = facts.add(ilka, { field: 'line' }).facts[0]!;
  facts.act(id, { action: 'end', seen: updatedAt });
  expect(app.store.getRecord(ilka).data.line ?? null).toBeNull();
  const tove = add({ name: 'Tove Halden' });
  facts.add(tove, { label: 'phone', value: '0700 555 262' });
  add({ name: 'Runa Eik' });
  for (const [name, value] of [['Ilka Brandvold', '0700 555 131'], ['Tove Halden', '0700 555 262']] as const) {
    const { last, line } = await looked(`What is the phone number of ${name}?`);
    expect(last).toContain(value);
    expect(line).toBeUndefined();
    // Its other empty fields are still named.
    const all = (await looked(`Which details are missing for ${name}?`)).line;
    expect(all).toContain('"Birthday" in');
    expect(all).not.toContain('"Phone"');
  }
  const { above, number } = await looked('Who has no phone number?');
  expect(above).toBe(`nothing is recorded for "Phone" in [${number('Runa Eik')}].`);
});

test('a word of the question that is only the key of a field, or that says "about", does not ask for that field', async () => {
  const { app, ask, open } = contacts();
  app.mind.profiles.organizations.create({ name: 'Alder Books' });
  for (const question of ['How many people work at Alder Books?', 'What do you know about Alder Books?']) {
    expect((await ask(open(), question, 'Yes.', { provider: 'local' })).last).not.toContain('nothing is recorded for');
  }
  expect((await ask(open(), 'Who are the key people of Alder Books?', 'Yes.', { provider: 'local' })).last).toMatch(/nothing is recorded for "Key people" in \[\d+\]\./);
});
