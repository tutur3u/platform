import { afterEach, beforeEach, expect, test } from 'bun:test';
import { parseSetup } from '../src/plan-setup/request';
import { planChat } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
let boats: string;
beforeEach(() => {
  at = planChat();
  boats = at.store.createCollection({ name: 'Boats', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'state', label: 'State', type: 'choice', options: ['Used', 'Sold'] }, { key: 'length', label: 'Length', type: 'number' }] }).id;
});
afterEach(() => at.close());
const step = (kind: string, parts: object) => ({ do: kind, dataset: 'Boats', name: '', target: '', type: 'text', options: [], ...parts });
async function ask(message: string, steps: object[], scope?: Parameters<typeof at.chat>[0]) {
  const chat = at.chat(scope);
  at.setups.replies.push({ asks: true, rest: false, steps });
  await at.talk(chat, message, [{ message: 'request', agrees: false, changes: [] }]);
  return at.plan(chat)!;
}
const save = (plan: Awaited<ReturnType<typeof ask>>, steps = plan.setup!.steps.map(({ id }) => id)) => at.plans.act(plan.threadId, plan.id, 'apply', { updatedAt: plan.updatedAt, steps, seen: plan.setup!.seen });
const now = () => { const { name, fields } = at.store.getCollection(boats); return [name, ...fields.map(({ label, options }) => options ? `${label}: ${options.join('/')}` : label)]; };

test('several changes to one dataset are one card, one Save and one Undo', async () => {
  const before = now();
  const plan = await ask('Rename Boats to Ships, call the length size and put it after the name, add lost to the state and rename sold to gone', [
    step('rename_dataset', { name: 'Ships' }), step('rename_field', { name: 'size', target: 'Length' }), step('move_field', { name: 'Length', target: 'Name' }),
    step('add_options', { name: 'State', options: ['lost'] }), step('rename_option', { name: 'State', target: 'Sold', options: ['gone'] })]);
  expect(plan.setup).toMatchObject({ left: [], late: [], takes: [], steps: [{ do: 'renameDataset', from: 'Boats', to: 'Ships' }, { do: 'renameField', from: 'Length', to: 'Size' }, { do: 'moveField', label: 'Length', afterLabel: 'Name' }, { do: 'addChoices', options: ['Lost'] }, { do: 'renameChoice', from: 'Sold', to: 'Gone' }] });
  expect(plan.setup!.steps.map((each) => each.unsure ?? false)).toEqual([false, false, false, false, false]);
  const saved = save(plan);
  expect(now()).toEqual(['Ships', 'Name', 'Size', 'State: Used/Gone/Lost']);
  at.act(saved, 'undo');
  expect(now()).toEqual(before);
});
test('what takes something away waits for a tick, and an archived dataset is named where it comes back', async () => {
  at.store.createRecords(boats, [{ name: 'Mo', length: 12 }]);
  const plan = await ask('Remove the length from Boats', [step('remove_field', { name: 'Length' })]);
  expect(plan.setup).toMatchObject({ steps: [{ do: 'removeField', label: 'Length' }], takes: ['d1'], counts: { d1: 1 } });
  const archive = await ask('Delete the dataset Boats and rename its length to size', [step('rename_field', { name: 'Size', target: 'Length' }), step('remove_dataset', {})]);
  expect(archive.setup).toMatchObject({ steps: [{ do: 'archive', name: 'Boats' }], takes: ['d2'], counts: { d2: 1 } });
  save(archive);
  expect(at.plans.saved()).toMatchObject([{ datasets: ['Boats'] }]);
  at.plans.undo(archive.id);
  expect(at.store.getCollection(boats).count).toBe(1);
});
test('an entry that came since stops the archive that was on screen', async () => {
  const plan = await ask('Archive Boats', [step('remove_dataset', {})]);
  at.store.createRecords(boats, [{ name: 'Mo' }]);
  expect(() => save(plan)).toThrow('learning_stale');
  expect(at.store.getCollection(boats).count).toBe(1);
});
test('a card never does its step to something that is called or is something else by now', async () => {
  const hand = (key: string, more: object) => at.store.updateFields(boats, at.store.getCollection(boats).fields.map((each) => each.key === key ? { ...each, ...more } : each));
  const friends = ['Ana', 'Bo'].map((name) => at.store.createRecords('default-contacts', [{ name }])[0]!.id);
  const link = at.relationships.create({ sourceId: friends[0]!, targetId: friends[1]!, label: 'friend' }).relationship;
  for (const [message, steps, change, back] of [
    ['Remove the length from Boats', step('remove_field', { name: 'Length' }), () => hand('length', { label: 'Owner phone' }), () => hand('length', { label: 'Length' })],
    ['Rename the length in Boats to size', step('rename_field', { name: 'Size', target: 'Length' }), () => hand('length', { label: 'Weight' }), () => hand('length', { label: 'Length' })],
    ['Put the length in Boats after the name', step('move_field', { name: 'Length', target: 'Name' }), () => hand('name', { label: 'Title' }), () => hand('name', { label: 'Name' })],
    ['Make the length in Boats a text', step('change_type', { name: 'Length', type: 'text' }), () => hand('length', { type: 'date' }), () => hand('length', { type: 'number' })],
    ['Add lost to the state in Boats', step('add_options', { name: 'State', options: ['Lost'] }), () => hand('state', { label: 'Colour' }), () => hand('state', { label: 'State' })],
    ['Take sold away from the state in Boats', step('remove_options', { name: 'State', options: ['Sold'] }), () => hand('state', { options: ['Used', 'Gone'] }), () => hand('state', { options: ['Used', 'Sold'] })],
    ['Rename sold to gone in the state of Boats', step('rename_option', { name: 'State', target: 'Sold', options: ['Gone'] }), () => hand('state', { label: 'Colour' }), () => hand('state', { label: 'State' })],
    ['Archive Boats', step('remove_dataset', {}), () => at.store.renameCollection(boats, 'Customers'), () => at.store.renameCollection(boats, 'Boats')],
    ['Rename Boats to Ships', step('rename_dataset', { name: 'Ships' }), () => at.store.renameCollection(boats, 'Customers'), () => at.store.renameCollection(boats, 'Boats')],
    ['Rename the connection friend to pal', { do: 'rename_type', dataset: '', name: 'pal', target: 'friend', type: 'text', options: [] }, () => at.relationships.relabel(link.id, 'Friend'), () => at.relationships.relabel(link.id, 'friend')],
  ] as const) {
    const plan = await ask(message, [steps]);
    expect([message, plan.setup?.steps.length, plan.setup?.late]).toEqual([message, 1, []]);
    change();
    const before = now();
    const later = at.plan(plan.threadId)!;
    expect([message, later.setup!.late, later.setup!.seen]).toEqual([message, ['d1'], {}]);
    for (const card of [plan, later]) expect(() => save(card)).toThrow('learning_stale');
    expect([message, ...now()]).toEqual([message, ...before]);
    back();
    expect([message, at.plan(plan.threadId)!.setup!.late]).toEqual([message, []]);
  }
});
test('the names on a card are those of the moment that Save compares with', async () => {
  const plan = await ask('Add a field port to Boats that links to Places', [step('new_field', { name: 'Port', type: 'relation', target: 'Places' })]);
  expect(plan.setup!.names).toEqual({ [boats]: 'Boats', [at.places]: at.store.getCollection(at.places).name });
  at.store.renameCollection(at.places, 'Harbours');
  expect(() => save(plan)).toThrow('learning_stale');
  const later = at.plan(plan.threadId)!;
  expect([later.setup!.names[at.places], later.setup!.late]).toEqual(['Harbours', []]);
  save(later);
  expect(now()).toContain('Port');
});
test('a link that becomes another type names the dataset it leads to until then', async () => {
  const { id: ports } = at.store.createCollection({ name: 'Ports', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
  at.store.updateFields(boats, [...at.store.getCollection(boats).fields, { key: 'home', label: 'Home', type: 'relation', target: ports }]);
  const [hue] = at.store.createRecords(ports, [{ name: 'Hue' }]);
  const [mo] = at.store.createRecords(boats, [{ name: 'Mo', home: hue!.id }]);
  const plan = await ask('Make the home in Boats a text', [step('change_type', { name: 'Home', type: 'text' })]);
  expect(plan.setup).toMatchObject({ late: [], steps: [{ do: 'retype', from: { target: ports } }], names: { [boats]: 'Boats', [ports]: 'Ports' } });
  at.store.renameCollection(ports, 'Harbours');
  expect(() => save(plan)).toThrow('learning_stale');
  const later = at.plan(plan.threadId)!;
  expect([later.setup!.late, later.setup!.names[ports]]).toEqual([[], 'Harbours']);
  expect(save(later).setup!.names[ports]).toBe('Harbours');
  expect(at.data(mo!.id).home).toBe('Hue');
});
test('a saved card still names the dataset that it archived itself, also behind a link', async () => {
  const ports = at.store.createCollection({ name: 'Ports', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
  at.store.updateFields(boats, [...at.store.getCollection(boats).fields, { key: 'home', label: 'Home', type: 'relation', target: ports }]);
  const saved = save(await ask('Make the home in Boats a text and archive Ports', [step('change_type', { name: 'Home', type: 'text' }), step('remove_dataset', { dataset: 'Ports' })]));
  expect(saved.setup!.steps.map(({ do: what }) => what)).toEqual(['retype', 'archive']);
  expect(saved.setup!.names).toEqual({ [boats]: 'Boats', [ports]: 'Ports' });
  // There is nothing to open.
  expect(saved.setup!.made).not.toHaveProperty(saved.setup!.steps[1]!.id);
  at.act(saved, 'undo');
  at.store.renameCollection(ports, 'Harbours');
  expect(at.plan(saved.threadId)!.setup!.names[ports]).toBe('Harbours');
});
test('says what it cannot do, and a limited chat changes only its own', async () => {
  const plan = await ask('Rename Contacts to People, remove the name and the colour from Boats, call used sold, and rename Boats to Ships', [step('rename_dataset', { dataset: 'Contacts', name: 'People' }), step('remove_field', { name: 'Name' }), step('remove_field', { name: 'Colour' }),
    step('rename_option', { name: 'State', target: 'Used', options: ['Sold'] }), step('rename_option', { name: 'Length', target: 'Used', options: ['New'] }), step('rename_dataset', { name: 'Ships' })]);
  expect(plan.setup!.left.map(({ reason, label }) => [reason, label])).toEqual([['keeps', undefined], ['first', 'Name'], ['field', 'Colour'], ['same', undefined], ['choice', undefined]]);
  const other = await ask('Rename Boats to Ships and add a website to Places', [step('rename_dataset', { name: 'Ships' }), step('new_field', { dataset: 'Places', name: 'Website' })], { kind: 'collections', ids: [at.places] });
  expect(other.setup).toMatchObject({ steps: [{ do: 'field' }], left: [{ reason: 'scope' }] });
});
test('another type shows what does not fit before Save and what was emptied after it', async () => {
  const [mo] = at.store.createRecords(boats, [{ name: 'Mo', state: 'Sold', length: 12 }]);
  const plan = await ask('Make the length in Boats a date', [step('change_type', { name: 'Length', type: 'date' })]);
  expect(plan.setup).toMatchObject({ takes: ['d1'], fits: { d1: { total: 1, lost: 1, examples: [{ id: mo!.id, title: 'Mo', value: '12' }] } }, steps: [{ do: 'retype', from: { label: 'Length', type: 'number' }, field: { type: 'date' } }] });
  // What is on the card comes from the entries at that moment. Nothing of it is kept with the card.
  expect((at.store.db.query('SELECT payload FROM learning_items WHERE id = ?').get(plan.id) as { payload: string }).payload).not.toContain('Mo');
  const saved = save(plan);
  expect(saved.setup!.fits).toEqual({ d1: { total: 0, lost: 1, examples: [] } });
  expect(at.data(mo!.id).length).toBeNull();
  at.act(saved, 'undo');
  expect(at.data(mo!.id).length).toBe(12);
});
test('without words for the choices they are what the entries say, and choices can go away', async () => {
  at.store.updateFields(boats, [...at.store.getCollection(boats).fields, { key: 'port', label: 'Port', type: 'text' }]);
  at.store.createRecords(boats, [{ name: 'Mo', port: 'Hué', state: 'Sold' }, { name: 'Ana', port: 'Hội An' }, { name: 'Rau', port: 'hué' }]);
  const plan = await ask('Make the port in Boats a choice and take sold away from the state', [step('change_type', { name: 'Port', type: 'choice' }), step('remove_options', { name: 'State', options: ['Sold'] })]);
  expect(plan.setup).toMatchObject({ takes: ['d2'], fits: { d1: { total: 3, lost: 0 }, d2: { lost: 1 } } });
  expect((plan.setup!.steps[0] as { field: { options: string[] } }).field.options.toSorted()).toHaveLength(2);
  expect(plan.setup!.steps[0]).not.toHaveProperty('unsure');
  save(plan);
  expect(at.store.getCollection(boats).fields.find(({ key }) => key === 'state')!.options).toEqual(['Used']);
});
test('choices from the entries keep their letters, and a link gives the names behind it', async () => {
  const [lan] = at.store.createRecords('default-contacts', [{ name: 'Lan Vo' }]);
  at.store.updateFields(boats, [...at.store.getCollection(boats).fields, { key: 'shop', label: 'Shop', type: 'text' }, { key: 'owner', label: 'Owner', type: 'relation', target: 'default-contacts' }]);
  const [mo] = at.store.createRecords(boats, [{ name: 'Mo', shop: 'eBay', owner: lan!.id }]);
  const plan = await ask('Make the shop and the owner in Boats a choice', [step('change_type', { name: 'Shop', type: 'choice' }), step('change_type', { name: 'Owner', type: 'choice' })]);
  expect(plan.setup).toMatchObject({ takes: [], steps: [{ field: { options: ['eBay'] } }, { field: { options: ['Lan Vo'] } }], fits: { d1: { total: 1, lost: 0 }, d2: { total: 1, lost: 0 } } });
  const saved = save(plan);
  expect([at.data(mo!.id).shop, at.data(mo!.id).owner]).toEqual(['eBay', 'Lan Vo']);
  at.act(saved, 'undo');
  expect(at.data(mo!.id).owner).toBe(lan!.id);
});
test('a dataset with a link to an archived one still takes a field, a choice and another type', async () => {
  const crew = at.store.createCollection({ name: 'Crew', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
  at.store.updateFields(boats, [...at.store.getCollection(boats).fields, { key: 'owner', label: 'Owner', type: 'relation', target: crew }]);
  at.store.deleteCollection(crew);
  const plan = await ask('In Boats add a field port, add lost to the state and make the length a text', [step('new_field', { name: 'Port' }), step('add_options', { name: 'State', options: ['Lost'] }), step('change_type', { name: 'Length', type: 'text' })]);
  expect(plan.setup).toMatchObject({ left: [], late: [], steps: [{ do: 'field' }, { do: 'addChoices' }, { do: 'retype' }] });
  save(plan);
  expect(now()).toEqual(['Boats', 'Name', 'State: Used/Sold/Lost', 'Length', 'Owner', 'Port']);
});
test('one step of a card never makes another one empty more than it said', async () => {
  const [mo] = at.store.createRecords(boats, [{ name: 'Mo', state: 'Sold' }]);
  const plan = await ask('In Boats rename sold to gone and make the state a choice of used, sold and lost', [step('rename_option', { name: 'State', target: 'Sold', options: ['Gone'] }), step('change_type', { name: 'State', type: 'choice', options: ['Used', 'Sold', 'Lost'] })]);
  expect(plan.setup).toMatchObject({ takes: [], fits: { d2: { total: 1, lost: 0 } } });
  expect(() => save(plan)).toThrow('learning_stale');
  expect(at.data(mo!.id).state).toBe('Sold');
  save(plan, ['d1']);
  expect(at.data(mo!.id).state).toBe('Gone');
});
test('a reply without the parts a step needs gives no step', () => {
  expect(parseSetup(JSON.stringify({ asks: true, steps: [step('rename_dataset', {}), step('rename_field', { target: 'Length' }), step('rename_option', { name: 'State', target: 'Used' })] }))!.steps).toEqual([]);
});
