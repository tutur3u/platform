import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { turnOf } from '../src/chat-changes/turns';
import { outdated } from '../src/plan-card/check';
import { evidenceFor } from '../src/plan-card/evidence';
import { parsePlan, planRequest, REQUEST_LIMITS } from '../src/plan-card/request';
import type { PlanStep, Proposed } from '../src/plan-card/types';
import { leftOut, planView } from '../src/plan-card/view';
import { ORGANIZATION_FIELDS } from '../src/profile/organizations';
import { ORGANIZATIONS } from '../src/profile/types';
import { edit, NO_YES, planChat, planReply, reasons, TODAY } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(); });
afterEach(() => at.close());
const request = { message: 'request', agrees: false, changes: [] };
const yes = { message: 'other', agrees: true, changes: [] };
const question = { message: 'question', agrees: false, changes: [] };
const add = (name: string, title: string, values: Extract<Proposed, { do: 'add' }>['values'] = [], dataset = 'Tasks'): Proposed => ({ do: 'add', name, dataset, title, values });
const refused = (code: string) => expect.objectContaining({ code });

describe('what is looked at again when a card is shown and at Save', () => {
  const late = (steps: PlanStep[], options?: Parameters<typeof at.context>[1]) => [...outdated(steps, at.context('', options))];
  const plan = (message: string, proposed: Proposed[]) => { const { steps, left } = at.check(message, proposed); expect([left, late(steps)]).toEqual([[], []]); return steps; };

  test('a record at the end of a connection, and the connection that should end', () => {
    const [mai, office, linh] = [at.contact('Mai Tran'), at.place('Office'), at.contact('Linh Vo')];
    const old = at.link(mai, linh, 'sister');
    const steps = plan('Connect Mai with the office, and no longer with Linh', [{ do: 'connect', from: mai, to: office, label: '' }, { do: 'disconnect', connection: old.id }]);
    at.store.deleteRecord(office);
    expect(late(steps)).toEqual(['s1']);
    at.relationships.relabel(old.id, 'cousin');
    expect(late(steps)).toEqual(['s1', 's2']);
  });
  test('the record a value comes from, for a field and for a new entry', () => {
    const [mai, other] = [at.contact('Mai Tran'), at.contact('Mai T.', { phone: '555 0100', note: 'Call after six' })];
    const steps = plan('Same phone for Mai, and add a task to call Mai T. with that note', [edit(mai, 'phone', '', { record: other, field: 'phone' }), add('a', 'call Mai T.', [{ field: 'details', value: '', from: { record: other, field: 'note' } }])]);
    at.store.updateRecord(other, { ...at.data(other), note: 'Never call' });
    expect(late(steps)).toEqual(['s1']);
    at.store.updateRecord(other, { ...at.data(other), phone: '555 0177' });
    expect(late(steps).toSorted()).toEqual(['s1', 's2']);
  });
  test('whether a new entry can still be added here, and what is connected to it', () => {
    const mai = at.contact('Mai Tran');
    const steps = plan('Add a task to water the plants and connect it with Mai', [add('a', 'water the plants'), { do: 'connect', from: 'a', to: mai, label: '' }]);
    expect(late(steps, { scope: { kind: 'records', ids: [mai] } })).toEqual(['s1', 's2']);
    at.task('Water the plants');
    expect(late(steps)).toEqual(['s1', 's2']);
  });
  test('whether the app would still take it', () => {
    const fair = at.event('Fair', { start_date: '2027-01-10', end_date: '2027-01-20' });
    const steps = plan('The fair ends on 12 January 2027', [edit(fair, 'end_date', '12 January 2027')]);
    at.store.updateRecord(fair, { ...at.data(fair), start_date: '2027-01-15' });
    expect(late(steps)).toEqual(['s1']);
  });
});

describe('what a step may not hold', () => {
  test('a new entry the app would refuse, a key as a title, or a connected record this chat may not use', () => {
    expect(reasons(at.check('Add an event called Fair. It starts on 10 January 2027. It ends on 5 January 2027.', [add('a', 'Fair', [{ field: 'start_date', value: '10 January 2027' }, { field: 'end_date', value: '5 January 2027' }], 'Events')]))).toEqual(['refused']);
    const key = `sk-${'a1B2c3D4'.repeat(5)}`;
    expect(reasons(at.check(`Add a task ${key}`, [add('a', key)]))).toEqual(['value']);
    const report = at.task('Report');
    const [fair, trip] = [at.event('Fair', { start_date: '2027-01-10', end_date: '2027-01-10', tasks: report }), at.event('Trip', { start_date: '2027-02-10', end_date: '2027-02-10' })];
    const same = [edit(trip, 'tasks', '', { record: fair, field: 'tasks' })];
    expect(at.check('The trip has the same tasks as the fair', same).steps).toHaveLength(1);
    expect(reasons(at.check('The trip has the same tasks as the fair', same, { scope: { kind: 'collections', ids: ['default-events'] } }))).toEqual(['value']);
    expect(reasons(at.check('The trip has the task Report', [edit(trip, 'tasks', 'Report')]))).toEqual(['value']);
  });
  test('a field that Lumen keeps itself', () => {
    const { id } = at.store.createCollection({ name: 'Files', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'modified', label: 'Modified', type: 'date' }] });
    const file = at.store.createRecords(id, [{ name: 'Plan' }])[0]!.id;
    expect(reasons(at.check('Plan was modified on 3 May 2026', [edit(file, 'Modified', '3 May 2026')]))).toEqual(['field']);
  });
  test('a value that an answer only took from a record', () => {
    const [mai, note] = [at.contact('Mai Tran'), at.store.createRecords('default-notes', [{ title: 'Calls', body: 'Her phone is 555 0999' }])[0]!.id];
    const before = [{ of: 'answer' as const, text: 'The note says 555 0999. Another number is 555 0111. Shall I use one?' }];
    expect(at.check('Yes', [edit(mai, 'phone', '555 0999')], { before, known: [mai, note] }).steps).toMatchObject([{ of: 'answer', unsure: true, origin: [note] }]);
    const [own] = at.check('Yes', [edit(mai, 'phone', '555 0111')], { before, known: [mai, note] }).steps;
    expect(own).toMatchObject({ after: '555 0111', of: 'answer' });
    expect(own).not.toHaveProperty('unsure');
  });
  test('a value that stands near one in a record is shown and not chosen', () => {
    const [mai, note] = [at.contact('Mai Tran'), at.store.createRecords('default-notes', [{ title: 'Walk', body: 'The clinic stands right at the end of the old harbour' }])[0]!.id];
    const before = [{ of: 'answer' as const, text: 'She may work at Harbour Clinic or at Oak Workshop.' }];
    expect(at.check('Yes', [edit(mai, 'organisation', 'Harbour Clinic')], { before, known: [mai, note] }).steps).toMatchObject([{ of: 'answer', unsure: true }]);
    expect(at.check('Yes', [edit(mai, 'organisation', 'Oak Workshop')], { before, known: [mai, note] }).steps[0]).not.toHaveProperty('unsure');
  });
  test('a quote in a pasted message is not chosen beforehand', () => {
    const mai = at.contact('Mai Tran');
    expect(at.check('Her email is "mai@example.test"', [edit(mai, 'email', 'mai@example.test')], { typed: false }).steps).toMatchObject([{ unsure: true }]);
  });
  test('two new entries under one name are not taken for each other', () => {
    const proposed = parsePlan(planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'Water the plants' }, { do: 'add', record: 'n1', field: 'Tasks', value: 'Rake the leaves' }]), { records: new Map(), connections: new Map() })!;
    expect(proposed.map((step) => step.do === 'add' && step.title)).toEqual(['Water the plants', 'Rake the leaves']);
    expect(reasons(at.check('Water the plants. Rake the leaves.', proposed))).toEqual(['differs', 'differs']);
  });
});

describe('what goes to the model', () => {
  test('no more than there is room for, and a record that does not fit has no number', () => {
    const long = 'word '.repeat(REQUEST_LIMITS.value / 5).trimEnd();
    const records = Array.from({ length: REQUEST_LIMITS.records }, (_, index) => at.store.getRecord(at.contact(`Guest ${index}`, { email: long, phone: long, organisation: long, note: long })));
    const { prompt, numbers } = planRequest({ message: 'Go', today: TODAY, earlier: [], records: records.map((record, index) => ({ number: index + 1, record })), collections: at.store.listCollections() }, at.relationships);
    expect(numbers.records.size).toBeLessThan(records.length);
    expect(prompt.length).toBeLessThan(REQUEST_LIMITS.text + 5_000);
    expect(prompt.match(/^\[\d+\] Contacts/gm)).toHaveLength(numbers.records.size);
  });
  test('an answer names records by the numbers of this request, not by its own', async () => {
    const [linh, mai] = [at.contact('Linh Vo'), at.contact('Mai Tran')];
    const chat = at.chat();
    await at.talk(chat, 'Who works there?', [question, '{"change":false}'], { answer: 'Linh Vo [1] and Mai Tran [2], says nobody [7].', used: [linh, mai] });
    const { asked } = await at.talk(chat, 'Give Mai Tran the phone 555 0100 and the note likes tea', [request, NO_YES, planReply([])]);
    expect(asked[2]).toContain('[1] Contacts: {"Name":"Mai Tran"');
    expect(asked[2]).toContain('Linh Vo [2] and Mai Tran [1], says nobody.');
  });
  test('no answer that the chat keeps back, and a yes to it means nothing older', async () => {
    const chat = at.chat();
    const hold = (id: string) => at.store.db.query("UPDATE chat_turns SET activity = '{\"mode\":\"standard\",\"steps\":[],\"unread\":true,\"held\":{\"facts\":[\"ab12\"],\"answer\":true}}' WHERE id = ?").run(id);
    await at.talk(chat, 'Any ideas?', [question, '{"change":false}'], { answer: 'I could add: Book the hotel.' });
    const { turn } = await at.talk(chat, 'Any others?', [question, '{"change":false}'], { answer: 'I could add: Water the plants.' });
    hold(turn.id);
    const { asked, turn: last } = await at.talk(chat, 'ok do it', [yes, planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'Book the hotel' }, { do: 'add', record: 'n2', field: 'Tasks', value: 'Water the plants' }])], { answer: 'Rake the leaves.' });
    expect(asked[1]).not.toContain('Water the plants');
    expect(at.plan(chat)).toBeUndefined();
    const answer = () => evidenceFor(at.store, at.relationships, turnOf(at.store, chat, last.id), { typed: true, dayFirst: false }, Date.now()).answer;
    expect(answer()).toBe('Rake the leaves.');
    hold(last.id);
    expect(answer()).toBe('');
  });
  test('a record of another organization than the one named stays out, also in a chat about chosen records', () => {
    at.store.createCollection({ id: ORGANIZATIONS, name: 'Organizations', fields: ORGANIZATION_FIELDS });
    at.store.createRecords(ORGANIZATIONS, ['Kite Trust', 'Blue Harbor'].map((name) => ({ name, relationship: 'member', status: 'active' })));
    const linh = at.contact('Linh Vo', { organisation: 'Blue Harbor' });
    const steps = [edit(linh, 'phone', '555 0100')];
    expect(reasons(at.check('Same as Kite Trust: 555 0100', steps))).toEqual(['record']);
    expect(at.check('Same as Kite Trust: 555 0100', steps, { scope: { kind: 'records', ids: [linh] } }).steps).toEqual([]);
  });
  test('nothing on a card names a record that was not given or may not be read here', () => {
    const [mai, linh] = [at.contact('Mai Tran'), at.contact('Linh Vo')];
    const context = at.context('', { known: [mai] });
    expect(leftOut([{ reason: 'value', step: edit(mai, 'phone', '1') }, { reason: 'record', step: edit(linh, 'phone', '1') }], [], context)).toEqual([{ reason: 'value', recordId: mai, field: 'phone' }, { reason: 'record' }]);
    const { steps } = at.check('Their phone is 555 0100', [edit(mai, 'phone', '555 0100'), edit(linh, 'phone', '555 0100')]);
    const row = { id: 'p', threadId: 'c', turnId: 't', status: 'open' as const, steps, left: [{ reason: 'value' as const, recordId: linh }], updatedAt: 1 };
    const { records } = planView(row, at.store, at.context('', { scope: { kind: 'records', ids: [mai] } }));
    expect(records).toEqual({ [mai]: expect.objectContaining({ title: 'Mai Tran' }), [linh]: null });
  });
});

describe('a press', () => {
  const open = async (chat = at.chat()) => {
    const mai = at.contact('Mai Tran');
    await at.talk(chat, 'Set her phone to 555 0100, add a task to call her and connect the two', [request, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }, { do: 'add', record: 'n1', field: 'Tasks', value: 'call her' }, { do: 'connect', record: 'n1', to: '1' }])], { used: [mai] });
    return { mai, chat, plan: at.plan(chat)! };
  };
  const writesNothing = (press: () => unknown, code: string) => { const before = at.everything(); expect(press).toThrow(refused(code)); expect(at.everything()).toBe(before); };

  test('is refused for a step that is not there, or that lacks the one it needs', async () => {
    const { plan } = await open();
    const [phone, task, link] = [plan.steps.find(({ do: what }) => what === 'edit')!.id, plan.steps.find(({ do: what }) => what === 'add')!.id, plan.steps.find(({ do: what }) => what === 'connect')!.id];
    writesNothing(() => at.act(plan, 'apply', [phone, 'nothing']), 'invalid_request');
    writesNothing(() => at.act(plan, 'apply', [phone, link]), 'invalid_request');
    expect(at.act(plan, 'apply', [task, link]).steps).toHaveLength(2);
  });
  test('counts only for the card as it was on screen, in its own chat, and not for a message that was replaced', async () => {
    const { plan } = await open();
    const shown = at.act(at.act(plan, 'skip'), 'show');
    writesNothing(() => at.act(plan, 'apply'), 'learning_stale');
    writesNothing(() => at.act({ ...shown, threadId: at.chat() }, 'apply'), 'not_found');
    at.store.db.query('UPDATE chat_turns SET receipt_for = ? WHERE id = ?').run('later', plan.turnId);
    writesNothing(() => at.act(shown, 'apply'), 'learning_stale');
  });
  test('the receipt says that it was taken back, also when an older version kept the row as it was', async () => {
    const { mai, chat, plan } = await open();
    const saved = at.act(plan, 'apply');
    at.plans.undo(plan.id);
    at.store.db.query("UPDATE learning_items SET status = 'accepted' WHERE id = ?").run(plan.id);
    at.store.updateRecord(mai, { ...at.data(mai), phone: '555 0100' });
    expect(at.plan(chat)!.status).toBe('undone');
    const before = at.everything();
    expect(at.act({ ...saved, updatedAt: at.plan(chat)!.updatedAt }, 'undo').status).toBe('undone');
    expect(at.everything()).toBe(before);
  });
  test('the steps are made from what is true when the reply comes', async () => {
    const mai = at.contact('Mai Tran', { phone: '555 0122' });
    const chat = at.chat();
    await at.talk(chat, 'Set her phone to 555 0100 and her note to likes tea', [request, () => {
      at.store.updateRecord(mai, { ...at.data(mai), phone: '555 0133' });
      return planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }, { do: 'edit', record: '1', field: 'Note', value: 'likes tea' }]);
    }], { used: [mai] });
    expect(at.plan(chat)).toMatchObject({ late: [], steps: [{ before: '555 0133', after: '555 0100' }, { after: 'likes tea' }] });
  });
  test('an answer that may not be used any more when the reply comes gives nothing', async () => {
    const mai = at.contact('Mai Tran');
    const chat = at.chat();
    await at.talk(chat, 'What about Mai?', [question, '{"change":false}'], { answer: 'Mai Tran [1] is ill. I could add: Buy grapes.', used: [mai] });
    await at.talk(chat, 'ok do it', [yes, () => { at.store.deleteRecord(mai); return planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'Buy grapes' }]); }]);
    expect(at.plan(chat)).toBeUndefined();
  });
});
