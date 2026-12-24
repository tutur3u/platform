import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { parseSetup, setupRequest } from '../src/plan-setup/request';
import { usedTypes } from '../src/db/relationship-types';
import { LumenError } from '../src/errors';
import { incomingLabel } from '../src/ui/lib/link-words';
import { planChat, planReply } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(); });
afterEach(() => at.close());
const request = { message: 'request', agrees: false, changes: [] };
const yes = { message: 'other', agrees: true, changes: [] };
const question = { message: 'question', agrees: false, changes: [] };
type Raw = Partial<Record<'dataset' | 'name' | 'target' | 'type', string>> & { options?: string[] };
const list = (dataset: string, name = 'Name') => ({ do: 'new_dataset', dataset, name, target: '', type: 'text', options: [] });
const field = (dataset: string, name: string, type = 'text', more: Raw = {}) => ({ do: 'new_field', dataset, name, target: '', type, options: [], ...more });
const wants = (...steps: object[]) => ({ asks: true, rest: false, steps });
const names = () => at.store.listCollections().map(({ name }) => name);
const save = (plan: NonNullable<ReturnType<typeof at.plan>>, steps = plan.setup!.steps.map(({ id }) => id)) =>
  at.plans.act(plan.threadId, plan.id, 'apply', { updatedAt: plan.updatedAt, steps, seen: plan.setup!.seen });
const codeOf = (work: () => unknown) => { try { work(); return 'fine'; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } };
/** One message in a chat of its own that only wants datasets or fields. */
async function ask(message: string, steps: object[], { scope = undefined as Parameters<typeof at.chat>[0], typed = true, rest = false, replies = [] as (string | object)[] } = {}) {
  const chat = at.chat(scope);
  at.setups.replies.push({ ...wants(...steps), rest });
  const { asked } = await at.talk(chat, message, [request, ...replies], { typed });
  return { chat, asked, plan: at.plan(chat) };
}
const SUPPLIERS = 'Make a dataset for my suppliers with price, contact and next delivery';
const steps = [list('Suppliers'), field('Suppliers', 'Price', 'number'), field('Suppliers', 'Contact', 'relation', { target: 'Contacts' }), field('Suppliers', 'Next delivery', 'date')];

describe('a dataset from a sentence', () => {
  test('stands on one card with its fields and types, is made by Save and taken back by Undo', async () => {
    const before = names();
    const { chat, asked, plan } = await ask(SUPPLIERS, steps);
    // Who only wants a dataset is not asked about records, and the request for it has none.
    expect(asked).toHaveLength(1);
    expect(plan).toMatchObject({ status: 'open', steps: [], left: [], setup: { late: [], left: [], steps: [{ id: 'd1', do: 'dataset', name: 'Suppliers', fields: [
      { label: 'Name', type: 'text' }, { label: 'Price', type: 'number' }, { label: 'Contact', type: 'relation', target: 'default-contacts' }, { label: 'Next delivery', type: 'date' }] }] } });
    expect(JSON.stringify(plan!.setup!.steps)).not.toMatch(/unsure|suggested/);
    expect(names()).toEqual(before);
    const saved = save(plan!);
    const made = at.store.listCollections().find(({ name }) => name === 'Suppliers')!;
    expect(saved).toMatchObject({ status: 'accepted', setup: { made: { d1: made.id } } });
    expect(made.fields.map(({ key }) => key)).toEqual(['name', 'price', 'contact', 'next_delivery']);
    expect(at.plans.saved()).toMatchObject([{ id: plan!.id, steps: 1, datasets: ['Suppliers'], records: [] }]);
    at.chats.remove(chat);
    at.plans.undo(plan!.id);
    expect(names()).toEqual(before);
    expect(at.plans.saved()).toEqual([]);
  });
  test('in Vietnamese, with a field that names each entry', async () => {
    const { plan } = await ask('Tạo giúp mình danh sách nhà cung cấp có giá và ngày giao tiếp theo', [list('Nhà cung cấp', ''), field('Nhà cung cấp', 'Giá', 'number'), field('Nhà cung cấp', 'Ngày giao tiếp theo', 'date')]);
    expect(plan!.setup!.steps).toEqual([{ id: 'd1', do: 'dataset', name: 'Nhà cung cấp', fields: [{ label: 'Tên', type: 'text' }, { label: 'Giá', type: 'number' }, { label: 'Ngày giao tiếp theo', type: 'date' }] }]);
  });
  test('what the person did not say is marked, and a name of Lumen’s own is not chosen', async () => {
    const { plan } = await ask('Make a dataset for my recipes', [list('Recipes'), field('Recipes', 'Cooking time', 'number'), field('Recipes', 'Course', 'choice', { options: ['Main', 'Dessert'] })]);
    expect(plan!.setup!.steps).toMatchObject([{ name: 'Recipes', fields: [{ label: 'Name' }, { label: 'Cooking time', suggested: true }, { label: 'Course', suggested: true }] }]);
    expect(plan!.setup!.steps[0]).not.toHaveProperty('unsure');
    const { plan: other } = await ask('I want to keep track of what I cook', [list('Recipes')]);
    expect(other!.setup!.steps).toMatchObject([{ name: 'Recipes', suggested: true, unsure: true }]);
  });
  test('pasted or quoted words choose nothing, and a "not" neither', async () => {
    for (const [message, typed] of [[SUPPLIERS, false], ['Her mail says "make a dataset for my suppliers"', true], ['Never make a dataset for my suppliers', true], ['Erstelle keine Liste suppliers', true]] as const) {
      const { plan } = await ask(message, steps, { typed });
      expect([message, plan!.setup!.steps[0]!.unsure]).toEqual([message, true]);
    }
  });
  test('a sentence in quotes chooses nothing, a name in quotes does', async () => {
    for (const [message, unsure] of [['My list has this line: “make a dataset suppliers”. What is that?', true], ['I want you to add my new task and "create a dataset suppliers"', true], ['Make a dataset called "Suppliers"', undefined], ['Tạo giúp mình bộ dữ liệu "suppliers"', undefined]] as const) {
      const { plan } = await ask(message, [list('Suppliers')]);
      expect([message, plan!.setup!.steps[0]!.unsure]).toEqual([message, unsure]);
    }
  });
  test('a name that holds a key leaves without it', async () => {
    const key = ['sk', 'proj', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St90'].join('-');
    at.store.createCollection({ name: `Access ${key}`, fields: [{ key: 'name', label: `Code ${key}`, type: 'text' }] });
    await ask('Make a dataset for my suppliers', [list('Suppliers')]);
    const { prompt } = at.setups.requests.at(-1)!;
    expect([prompt.includes('Access'), prompt.includes(key)]).toEqual([true, false]);
  });
  test('a field that says yes or no can be asked for with a "whether"', async () => {
    for (const [message, name, last] of [['Make a list of my games and whether I still own it', 'Games', 'Own'], ['Tạo danh sách trò chơi, còn giữ hay không, và lưu lại giúp mình', 'Trò chơi', 'Còn giữ']] as const) {
      const { plan } = await ask(message, [list(name), field(name, last, 'boolean')]);
      expect([message, plan!.setup!.steps[0]!.unsure]).toEqual([message, undefined]);
    }
  });
  test('after a yes the offer goes along, and the person chooses what the answer named', async () => {
    for (const [message, reply] of [['Yes please', yes], ['do it', '{"change":false,"offer":true,"setup":true}']] as const) {
      const chat = at.chat();
      await at.talk(chat, 'How can I track my plants?', [question, '{"change":false}'], { answer: 'I can make a dataset Plants with the field Height. Shall I?' });
      at.setups.replies.push(wants(list('Plants'), field('Plants', 'Height', 'number')));
      const { asked } = await at.talk(chat, message, [reply]);
      expect(asked).toHaveLength(1);
      expect(at.setups.requests.at(-1)!.prompt).toContain('The last answer:\n"I can make a dataset Plants');
      expect(at.plan(chat)!.setup!.steps).toMatchObject([{ name: 'Plants', fields: [{ label: 'Name' }, { label: 'Height', type: 'number', suggested: true }], unsure: true }]);
    }
  });
});

describe('a field from a sentence', () => {
  test('goes to the dataset that is named, after the ones it has', async () => {
    const { plan } = await ask('Add a field opening hours to Places', [field('Places', 'Opening hours')]);
    expect(plan!.setup!.steps).toEqual([{ id: 'd1', do: 'field', collectionId: at.places, field: { label: 'Opening hours', type: 'text' } }]);
    save(plan!);
    expect(at.store.getCollection(at.places).fields.map(({ label }) => label)).toEqual(['Name', 'City', 'Opening hours']);
    at.act(at.plan(plan!.threadId)!, 'undo');
    expect(at.store.getCollection(at.places).fields.map(({ label }) => label)).toEqual(['Name', 'City']);
  });
  test('two at once, of which one can be left out, and Undo names a dataset that was used since', async () => {
    const { chat, plan } = await ask('Add the fields rating and website to Places', [field('Places', 'Rating', 'number'), field('Places', 'Website')]);
    const place = at.place('Harbour');
    save(plan!, ['d1']);
    expect(at.store.getCollection(at.places).fields.map(({ label }) => label)).toEqual(['Name', 'City', 'Rating']);
    expect(at.plan(chat)!.setup!.steps).toHaveLength(1);
    at.store.updateRecord(place, { name: 'Harbour', rating: 4 });
    expect(codeOf(() => at.act(at.plan(chat)!, 'undo'))).toBe('plan_changed');
    expect(at.data(place).rating).toBe(4);
    expect(at.plan(chat)!.status).toBe('accepted');
  });
  test('says what is there already or unknown', async () => {
    const { plan } = await ask('Add the fields city and website to Places', [field('Places', 'City'), field('Places', 'Website')]);
    expect(plan!.setup!.left).toEqual([{ reason: 'there', collectionId: at.places, label: 'City' }]);
    const { plan: other } = await ask('Add a website to Places and size to Boats', [field('Places', 'Website'), field('Boats', 'Size')]);
    expect(other!.setup!.left).toEqual([{ reason: 'dataset', label: 'Size' }]);
    const { plan: twice } = await ask('Make a dataset Places and a dataset Boats', [list('Places'), field('Places', 'Website'), list('Boats')]);
    expect(twice!.setup).toMatchObject({ steps: [{ name: 'Boats' }], left: [{ reason: 'exists', collectionId: at.places }] });
    const { chat, plan: none } = await ask('Add a city to Places', [field('Places', 'City')]);
    expect(none).toBeUndefined();
    expect(Object.values(at.service.thread(chat).notes)).toEqual(['nothing']);
  });
  test('goes to a built-in dataset as well, and only that field goes away again', async () => {
    const before = at.store.getCollection('default-contacts').fields;
    const mai = at.contact('Mai Tran', { phone: '555 0100' });
    const { plan } = await ask('Add Zalo to Contacts', [field('Contacts', 'Zalo')]);
    expect(plan!.setup!.steps).toMatchObject([{ do: 'field', collectionId: 'default-contacts', field: { label: 'Zalo' } }]);
    const saved = save(plan!);
    expect(at.store.getCollection('default-contacts').fields).toEqual([...before, { key: 'zalo', label: 'Zalo', type: 'text' }]);
    at.store.updateRecord(mai, { ...at.data(mai), zalo: 'mai' });
    expect(codeOf(() => at.act(saved, 'undo'))).toBe('plan_changed');
    at.store.updateRecord(mai, { ...at.data(mai), zalo: null });
    at.act(saved, 'undo');
    expect(at.store.getCollection('default-contacts').fields).toEqual(before);
    // What Lumen brings itself never goes, whoever asks.
    expect(codeOf(() => at.store.narrowBuiltIn('default-contacts', before.slice(0, -1)))).toBe('invalid_fields');
  });
  test('a chat that is limited changes only its own datasets, and the names of others do not leave', async () => {
    at.store.createCollection({ name: 'Secret plans', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
    const { plan } = await ask('Add a website to Places and to Secret plans, and make a dataset Boats', [field('Places', 'Website', 'relation', { target: 'Secret plans' }), field('Secret plans', 'Website'), list('Boats')], { scope: { kind: 'collections', ids: [at.places] } });
    expect(plan!.setup).toMatchObject({ steps: [{ collectionId: at.places, field: { label: 'Website', type: 'text' } }], left: [{ reason: 'scope' }, { reason: 'scope', label: 'Website' }] });
    expect(at.setups.requests.at(-1)!.prompt).not.toContain('"Secret plans"');
  });
});

describe('together with records', () => {
  test('one card, one Save, one Undo', async () => {
    const mai = at.contact('Mai Tran');
    const chat = at.chat();
    at.setups.replies.push({ ...wants(field('Places', 'Website')), rest: true });
    const { asked } = await at.talk(chat, 'Add a website to Places and set the phone of Mai Tran to 555 0100', [request, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }])], { used: [mai] });
    expect(asked).toHaveLength(2);
    const plan = at.plan(chat)!;
    expect(plan).toMatchObject({ steps: [{ do: 'edit', after: '555 0100' }], setup: { steps: [{ do: 'field' }] } });
    save(plan, ['s1', 'd1']);
    expect([at.data(mai).phone, at.store.getCollection(at.places).fields.length]).toEqual(['555 0100', 3]);
    // Undo is all or nothing, also when only the second part of it cannot be done.
    at.store.createRecords(at.places, [{ name: 'Harbour', website: 'harbour.test' }]);
    expect(codeOf(() => at.act(at.plan(chat)!, 'undo'))).toBe('plan_changed');
    expect(at.data(mai).phone).toBe('555 0100');
  });
  test('what else was asked for and is on no card gets a line', async () => {
    const { plan } = await ask('Add a website to Places and sort them nicely', [field('Places', 'Website')], { rest: true, replies: [planReply([], false)] });
    expect(plan!.setup!.left).toEqual([{ reason: 'rest' }]);
  });
  test('a message for records alone gets the same card as before', async () => {
    const mai = at.contact('Mai Tran');
    const chat = at.chat();
    await at.talk(chat, 'Set her phone to 555 0100', [request, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }])], { used: [mai] });
    expect(at.plan(chat)).not.toHaveProperty('setup');
    expect(at.store.db.query("SELECT key FROM learning_items WHERE key LIKE 'plan:%'").all()).toEqual([{ key: 'plan:card' }]);
  });
});

describe('a kind of connection', () => {
  const kind = (name: string, target = '') => ({ do: 'new_type', dataset: '', name, target, type: 'text', options: [] });
  const rename = (dataset: string, name: string, target = '') => ({ do: 'rename_type', dataset, name, target, type: 'text', options: [] });
  const labels = () => usedTypes(at.store);
  test('is made with both directions and goes away again with Undo', async () => {
    const { plan } = await ask('Add a connection type "supplier of", from the other side supplied by', [kind('supplier of', 'supplied by')]);
    // What stands in a quote alone is not chosen beforehand.
    expect(plan!.setup!.steps).toMatchObject([{ id: 'd1', do: 'type', label: 'supplier of', reverse: 'supplied by' }]);
    save(plan!);
    expect(labels()).toEqual([{ label: 'supplier of', reverse: 'supplied by', count: 0 }]);
    expect(at.plans.saved()).toMatchObject([{ datasets: ['supplier of'] }]);
    at.act(at.plan(plan!.threadId)!, 'undo');
    expect(labels()).toEqual([]);
  });
  test('is found by its name in the message when the reply forgets which one, and is then not chosen beforehand', async () => {
    const [mai, linh, office] = [at.contact('Mai Tran'), at.contact('Linh Vo'), at.place('Office')];
    at.link(mai, office, 'works for');
    const { plan } = await ask('Rename the connection type works for to employed by', [rename('', 'employed by')]);
    expect(plan!.setup!.steps).toMatchObject([{ do: 'renameType', from: 'works for', to: 'employed by', unsure: true }]);
    // With two of them in the message, or none, nobody guesses.
    at.link(linh, office, 'friend of');
    for (const message of ['Rename the connection types works for and friend of to close to', 'Rename that connection type to close to']) {
      expect((await ask(message, [rename('', 'close to')])).plan?.setup?.steps ?? []).toEqual([]);
    }
  });
  test('gets another name on every connection, and Undo leaves what somebody changed since', async () => {
    const [mai, linh, office, shop] = [at.contact('Mai Tran'), at.contact('Linh Vo'), at.place('Office'), at.place('Shop')];
    const [one, two, three] = [at.link(mai, office, 'cộng tác'), at.link(linh, office, 'Cộng tác'), at.link(linh, shop, 'Cộng tác')];
    const other = at.link(mai, linh, 'friend of');
    const { plan } = await ask('Rename the connection cộng tác to partner of', [rename('cộng tác', 'partner of')]);
    expect(plan!.setup).toMatchObject({ steps: [{ do: 'renameType', to: 'partner of' }], counts: { d1: 3 }, late: [] });
    expect(plan!.setup!.steps[0]).not.toHaveProperty('unsure');
    const saved = save(plan!);
    expect(saved.setup!.counts).toEqual({ d1: 3 });
    const word = (id: string) => at.relationships.get(id).label;
    expect([one, two, three, other].map(({ id }) => word(id))).toEqual(['partner of', 'partner of', 'partner of', 'friend of']);
    at.relationships.relabel(two.id, 'landlord of');
    at.relationships.remove(three.id);
    at.act(saved, 'undo');
    expect([word(one.id).toLowerCase(), word(two.id), word(three.id)]).toEqual(['cộng tác', 'landlord of', 'partner of']);
    expect(at.relationships.get(three.id).status).toBe('removed');
  });
  test('a rename of connections that changed since is not saved, and two kinds never become one', async () => {
    const [mai, office, shop] = [at.contact('Mai Tran'), at.place('Office'), at.place('Shop')];
    at.link(mai, office, 'works at');
    const { plan } = await ask('Rename the connection works at to employed by', [rename('works at', 'employed by')]);
    at.link(mai, shop, 'works at');
    expect(codeOf(() => save(plan!))).toBe('learning_stale');
    at.link(office, shop, 'employed by');
    expect(at.plan(plan!.threadId)!.setup!.late).toEqual(['d1']);
    const { plan: left } = await ask('Rename works at to employed by, visits to sees, and add a website to Places', [rename('works at', 'employed by'), rename('visits', 'sees'), field('Places', 'Website')]);
    expect(left!.setup!.left).toEqual([{ reason: 'type', label: 'employed by' }, { reason: 'noType', label: 'visits' }]);
  });
  test('a limited chat neither changes nor sends them', async () => {
    at.link(at.contact('Mai Tran'), at.place('Office'), 'secretly owns');
    const { plan } = await ask('Add a website to Places and a connection type rents', [field('Places', 'Website'), kind('rents')], { scope: { kind: 'collections', ids: [at.places] } });
    expect(plan!.setup!.left).toEqual([{ reason: 'scope' }]);
    expect(at.setups.requests.at(-1)!.prompt).not.toContain('secretly owns');
  });
  test('reads from the other end in the person’s words', () => {
    const own = [{ label: 'supplier of', reverse: 'supplied by' }, { label: 'works at', reverse: 'our office of' }];
    expect(['Supplier of', 'supplied by', 'works at', 'leads', 'rents'].map((label) => incomingLabel(label, own))).toEqual(['supplied by', 'supplier of', 'our office of', 'led by', '← rents']);
  });
});

describe('Save', () => {
  test('writes only what was on screen', async () => {
    const { plan } = await ask(SUPPLIERS, steps);
    const press = (body: object) => codeOf(() => at.plans.act(plan!.threadId, plan!.id, 'apply', { updatedAt: plan!.updatedAt, steps: ['d1'], ...body }));
    expect(press({})).toBe('learning_stale');
    expect(press({ seen: { d1: 'other' } })).toBe('learning_stale');
    expect(press({ steps: ['d2'], seen: plan!.setup!.seen })).toBe('invalid_request');
    at.store.createCollection({ name: 'Suppliers', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
    expect(at.plan(plan!.threadId)!.setup!.late).toEqual(['d1']);
    expect(press({ seen: plan!.setup!.seen })).toBe('learning_stale');
    expect(names().filter((name) => name === 'Suppliers')).toHaveLength(1);
  });
  test('the receipt has no name and goes with a dataset that is gone for good', async () => {
    const { plan } = await ask(SUPPLIERS, steps);
    save(plan!);
    const receipts = () => at.store.db.query("SELECT key, value FROM meta WHERE key LIKE 'setting.plan.%'").all() as { key: string; value: string }[];
    expect(receipts()).toHaveLength(1);
    expect(receipts()[0]!.key).toBe(`setting.plan.setup.${plan!.id}`);
    expect(receipts()[0]!.value).not.toMatch(/Suppliers|Price|Contact/);
    at.plans.receipts.sweep();
    expect(receipts()).toHaveLength(1);
    at.store.db.query("DELETE FROM collections WHERE name = 'Suppliers'").run();
    at.plans.receipts.sweep();
    expect(receipts()).toHaveLength(0);
  });
});

test('the request has the names of datasets and fields, and no record, key or option', () => {
  at.contact('Mai Tran', { phone: '555 0100' });
  const { system, prompt } = setupRequest({ message: 'A list of boats', earlier: ['I like boats'], offered: null, collections: at.store.listCollections(), types: [{ label: 'works at', count: 2 }] });
  expect(prompt).toContain('Their kinds of connection:\n- "works at"');
  expect(prompt).toContain('- "Places": "Name" (text), "City" (text)');
  expect(prompt).not.toMatch(/Mai|555|in_progress/);
  expect(system).not.toContain('last answer');
});
test('a reply that is none, or says that nothing is asked for, gives no step', () => {
  expect(parseSetup('no')).toBeNull();
  expect(parseSetup(JSON.stringify({ asks: false, rest: true, steps: [list('Boats')] }))).toMatchObject({ asks: false, steps: [] });
  expect(parseSetup(JSON.stringify({ asks: true, rest: false, steps: [field('boats', 'Length', 'metres'), list('Boats'), { do: 'drop_dataset', dataset: 'Boats' }] }))!.steps).toEqual([{ do: 'dataset', name: 'Boats', first: 'Name', fields: [{ label: 'Length', type: 'text', options: [], target: '' }] }]);
});
