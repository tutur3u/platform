import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChangeItem } from '../src/chat-changes/types';
import { Eraser } from '../src/data/erase';
import { RawStore } from '../src/data/raw-store';
import { LumenError } from '../src/errors';
import { chatChangesRoutes } from '../src/server/chat-changes-routes';
import { withAudit } from '../src/server/insights-routes';
import { dispatch } from '../src/server/router';
import { ChangeWriter } from '../src/chat-changes/write';
import { changesSetup, say, type Setup } from './chat-changes-setup';
import { memoryKeychain, temporaryHome } from './helpers';

/** What a person presses is what is written: the card as it was on screen, in full, or nothing. */
let s: Setup;
beforeEach(() => { s = changesSetup(); });
afterEach(() => s.close());
const works = (name = 'Mai', value = 'the harbour clinic') => ({ changes: [say('field', name, 'Organisation', value)] });
const phone = (name = 'Mai', value = '0903 123 456') => ({ changes: [say('field', name, 'Phone', value)] });
const refuses = (work: () => unknown, code: string) => {
  try { work(); } catch (error) { expect((error as LumenError).code).toBe(code); return; }
  throw new Error(`Expected ${code}`);
};
const dataset = (name: string, fields: [string, string][] = []) => s.store.createCollection({ name, fields: [{ key: 'name', label: 'Name', type: 'text' }, ...fields.map(([key, label]) => ({ key, label, type: 'text' as const }))] }).id;
const add = (id: string, data: object) => s.store.createRecords(id, [data])[0]!.id;

describe('a press counts only for the card that was on screen', () => {
  const hoa = async () => {
    const thread = s.chat();
    const turn = await s.send(thread, "Hoa's phone is 0903 123 456.", phone('Hoa'));
    const [shown] = s.items(thread) as [ChangeItem];
    return { thread, turn, shown, id: s.contact('Hoa', { phone: '0999 888 777' }) };
  };

  test('a second window that still shows "Add" does not replace a value', async () => {
    const { thread, shown, id } = await hoa();
    const changed = s.press(shown, 'apply');
    expect(changed.ops).toMatchObject([{ op: 'set', recordId: id }]);
    refuses(() => s.press(shown, 'apply', {}, s.make()), 'learning_stale');
    refuses(() => s.press(shown, 'skip', {}, s.make()), 'learning_stale');
    expect([s.data(id).phone, s.items(thread)[0]!.status]).toEqual(['0999 888 777', 'open']);
    // Whoever saw the old number can replace it.
    expect(s.press(changed, 'apply').status).toBe('accepted');
    expect(s.data(id).phone).toBe('0903 123 456');
  });

  test('Save all that is sent twice does not replace a value', async () => {
    const { turn, shown, id } = await hoa();
    s.pressAll(turn.id, 'apply', [shown]);
    refuses(() => s.pressAll(turn.id, 'apply', [shown]), 'learning_stale');
    expect(s.data(id).phone).toBe('0999 888 777');
  });

  test('a choice, Show again and Undo need it too, and a press without it is refused', async () => {
    const { thread, shown, id } = await hoa();
    const other = s.contact('Hoa');
    const choice = s.press(shown, 'apply');
    expect(choice.ask?.options).toEqual([id, other]);
    refuses(() => s.press(shown, 'apply', { choice: other }), 'learning_stale');
    const away = s.press(choice, 'skip');
    refuses(() => s.press(choice, 'show'), 'learning_stale');
    refuses(() => s.press(choice, 'apply', { choice: other }), 'learning_stale');
    const saved = s.press(s.press(away, 'show'), 'apply', { choice: other });
    refuses(() => s.press(away, 'undo'), 'learning_stale');
    for (const body of [undefined, {}, { updatedAt: '1' }]) refuses(() => s.changes.act(thread, saved.id, 'undo', body), 'invalid_request');
    refuses(() => s.press(saved, 'delete'), 'not_found');
    expect(s.press(saved, 'undo').status).toBe('undone');
    // It is done, so the same press again changes nothing.
    expect(s.press(saved, 'undo').status).toBe('undone');
  });

  test('ending a former workplace and bringing it back count only for the connection as it was shown, and only while changes are on', async () => {
    const [mai, old, thread] = [s.contact('Mai'), s.place('Old Clinic'), s.chat()];
    const { id } = s.relationships.create({ sourceId: mai, targetId: old, label: 'works at' }).relationship;
    s.place('Harbour Clinic');
    await s.saved(thread, 'Mai now works at the harbour clinic.', works());
    const it = (item = s.items(thread)[0]!) => ({ connection: { id: item.old[0]!.id, updatedAt: item.old[0]!.updatedAt } });
    const before = it();
    expect(before.connection.id).toBe(id);
    s.relationships.relabel(id, 'employed at');
    refuses(() => s.act(thread, 'end', before), 'learning_stale');
    refuses(() => s.act(thread, 'end'), 'learning_stale');
    s.relationships.relabel(id, 'works at');
    s.changes.saveSettings({ on: false });
    refuses(() => s.act(thread, 'end', it()), 'chat_changes_off');
    s.changes.saveSettings({ on: true });
    refuses(() => s.act(thread, 'keep', it()), 'learning_stale');
    s.act(thread, 'end', it());
    const ended = it();
    // Somebody brought it back and ended it again.
    s.relationships.restore(id);
    s.relationships.remove(id, s.relationships.find(id)!.updatedAt);
    refuses(() => s.act(thread, 'keep', ended), 'learning_stale');
    expect(s.relationships.find(id)!.status).toBe('removed');
  });
});

describe('the card holds everything that Save writes', () => {
  test('a workplace that has another name now makes the card stale, and nothing is written', async () => {
    const [mai, clinic, thread] = [s.contact('Mai'), s.place('Harbour Clinic'), s.chat()];
    await s.send(thread, 'Mai now works at the harbour clinic.', works());
    await s.send(thread, 'Hoa now works at the harbour clinic.', works('Hoa'));
    const cards = s.items(thread);
    expect(cards.map(({ stale, records }) => [stale, records[clinic]!.title])).toEqual([[false, 'Harbour Clinic'], [false, 'Harbour Clinic']]);
    s.store.updateRecord(clinic, { ...s.data(clinic), name: 'Old Prison' });
    expect(s.items(thread).map(({ stale }) => stale)).toEqual([true, true]);
    const before = s.everything();
    for (const card of cards) refuses(() => s.press(card, 'apply'), 'learning_stale');
    expect(s.everything()).toBe(before);
    s.store.updateRecord(clinic, { ...s.data(clinic), name: 'harbour clinic' });
    s.press(cards[0]!, 'apply');
    expect(s.relationships.forRecord(mai)).toMatchObject([{ record: { id: clinic } }]);
  });

  const event = (title: string, start: string, end = start, more: object = {}) => add('default-events', { title, start_date: start, end_date: end, ...more });
  const moves = (name: string, value: string, field = 'Start date') => ({ changes: [say('field', name, field, value)] });

  test('an event that moves keeps its length, and the card shows both days', async () => {
    const [day, week, thread] = [event('Museum visit', '2027-01-12'), event('Winter fair', '2027-01-08', '2027-01-10', { start_time: '18:00', end_time: '09:00' }), s.chat()];
    for (const [id, name, to, start, end] of [[day, 'Museum visit', '14 January 2027', '2027-01-14', '2027-01-14'], [week, 'Winter fair', '3 March 2027', '2027-03-03', '2027-03-05'], [day, 'Museum visit', '10 January 2027', '2027-01-10', '2027-01-10']] as const) {
      const before = s.data(id);
      await s.send(thread, `Move the ${name} to ${to}.`, moves(name, to));
      const at = s.items(thread).length - 1;
      expect(s.items(thread)[at]).toMatchObject({ stale: false, ops: [{ op: 'set', recordId: id, fields: [{ key: 'start_date', before: before.start_date, after: start }, { key: 'end_date', before: before.end_date, after: end }] }] });
      expect(s.act(thread, 'apply', undefined, at).status).toBe('accepted');
      expect(s.data(id)).toMatchObject({ start_date: start, end_date: end });
      if (id === week) { s.act(thread, 'undo', undefined, at); expect(s.data(id)).toEqual(before); }
    }
  });

  test('an end that was said is not moved, and a change that Save would refuse is no card', async () => {
    const [id, thread] = [event('Museum visit', '2027-01-12', '2027-01-12', { start_time: '10:00', end_time: '12:00' }), s.chat()];
    const both = { changes: [say('field', 'Museum visit', 'Start date', '14 January 2027'), say('field', 'Museum visit', 'End date', '16 January 2027')] };
    // The end stands too far from the name to be sure, so it is not worked out from the start either.
    await s.send(thread, 'Museum visit: start date 14 January 2027, end date 16 January 2027.', both);
    expect(s.items(thread)).toHaveLength(0);
    await s.send(thread, 'The start date of the Museum visit is 14 January 2027. The end date of the Museum visit is 16 January 2027.', both);
    expect(s.items(thread)[0]!.ops).toMatchObject([{ fields: [{ key: 'start_date', after: '2027-01-14' }, { key: 'end_date', after: '2027-01-16' }] }]);
    for (const [message, field, value] of [['The end date of the Museum visit is 10 January 2027.', 'End date', '10 January 2027'], ['The start time of the Museum visit is 15:00.', 'Start time', '15:00']] as const) await s.send(thread, message, moves('Museum visit', value, field));
    expect(s.items(thread)).toHaveLength(1);
    await s.send(thread, 'The start time of the Museum visit is 11:00.', moves('Museum visit', '11:00', 'Start time'));
    expect(s.items(thread)).toHaveLength(2);
    s.act(thread, 'apply', undefined, 1);
    expect(s.data(id).start_time).toBe('11:00');
  });

  test('events of one name move as a choice when they are equally long, and not at all when they are not', async () => {
    const [first, second, thread] = [event('Workshop', '2027-01-12', '2027-01-13'), event('Workshop', '2027-02-01', '2027-02-02'), s.chat()];
    await s.send(thread, 'Move the Workshop to 5 March 2027.', moves('Workshop', '5 March 2027'));
    expect(s.items(thread)[0]!.ask).toMatchObject({ options: [first, second], before: { [first]: { start_date: '2027-01-12', end_date: '2027-01-13' }, [second]: { start_date: '2027-02-01', end_date: '2027-02-02' } } });
    s.act(thread, 'apply', { choice: second });
    expect(s.data(second)).toMatchObject({ start_date: '2027-03-05', end_date: '2027-03-06' });
    expect(s.data(first)).toMatchObject({ start_date: '2027-01-12', end_date: '2027-01-13' });
    s.store.updateRecord(first, { ...s.data(first), end_date: '2027-01-15' });
    await s.send(thread, 'Move the Workshop to 9 March 2027.', moves('Workshop', '9 March 2027'));
    expect(s.items(thread)).toHaveLength(1);
  });

  test('only an event has an end that moves along', async () => {
    const dates = ['start_date', 'end_date'].map((key) => ({ key, label: key === 'start_date' ? 'Start date' : 'End date', type: 'date' as const }));
    const { id } = s.store.createCollection({ name: 'Leases', fields: [{ key: 'name', label: 'Name', type: 'text' }, ...dates] });
    const thread = s.chat();
    s.store.createRecords(id, [{ name: 'Harbour flat', start_date: '2027-01-08', end_date: '2028-01-07' }]);
    await s.send(thread, 'The start date of Harbour flat is 9 January 2027.', { changes: [say('field', 'Harbour flat', 'Start date', '9 January 2027')] });
    expect(s.items(thread)[0]!.ops).toMatchObject([{ fields: [{ key: 'start_date', after: '2027-01-09' }] }]);
    expect((s.items(thread)[0]!.ops[0] as { fields: unknown[] }).fields).toHaveLength(1);
  });

  test('what would not be written as it is shown cannot be saved, and a value said in two ways leaves the others alone', async () => {
    const [mai, thread] = [s.contact('Mai'), s.chat()];
    const [first, second] = ['0903 123 456', '0911 222 333'].map((after) => ({ key: 'phone', before: null, after }));
    const writer = new ChangeWriter(s.store, s.relationships);
    expect([writer.fitting(mai, [first!]), writer.fitting(mai, [first!, second!])]).toEqual([true, false]);
    await s.send(thread, "Mai's phone is 0903 123 456. Mai's email is mai@clinic.example. Mai's phone is 0911 222 333.", { changes: [say('field', 'Mai', 'Phone', '0903 123 456'), say('field', 'Mai', 'Email', 'mai@clinic.example'), say('field', 'Mai', 'Phone', '0911 222 333')] });
    expect(s.items(thread).map(({ ops }) => ops)).toEqual([[{ op: 'set', recordId: mai, fields: [{ key: 'email', before: null, after: 'mai@clinic.example' }] }]]);
  });

  test('a day that can be two is asked with the end that belongs to each', async () => {
    const [id, thread] = [event('Winter fair', '2027-01-08', '2027-01-10'), s.chat()];
    await s.send(thread, 'The start date of Winter fair is 02/03/2027.', { changes: [say('field', 'Winter fair', 'Start date', '02/03/2027')] });
    const item = s.items(thread)[0]!;
    expect(item.days!.options.map((fields) => fields.map(({ after }) => after))).toEqual([['2027-02-03', '2027-02-05'], ['2027-03-02', '2027-03-04']]);
    s.press(item, 'apply', { choice: '2027-03-02' });
    expect(s.data(id)).toMatchObject({ start_date: '2027-03-02', end_date: '2027-03-04' });
  });

  test('a repeating event is offered only when it can begin on that very day', async () => {
    const thread = s.chat();
    event('Weekly call', '2027-01-04', '2027-01-04', { repeat: 'every monday' });
    await s.send(thread, 'Move the Weekly call to 13 January 2027.', moves('Weekly call', '13 January 2027'));
    for (const item of s.items(thread)) { const [op] = s.press(item, 'apply').ops; expect(op).toMatchObject({ fields: [{ after: '2027-01-13' }, { after: '2027-01-13' }] }); }
  });

  test('a card that Save would refuse by now cannot be pressed, and comes back when the record does', async () => {
    const [mai, first, second, thread] = [s.contact('Mai', { phone: '0999' }), s.contact('An', { phone: '1' }), s.contact('An', { phone: '2' }), s.chat()];
    await s.send(thread, "Mai's phone is 0903 123 456.", phone());
    await s.send(thread, "An's phone is 0903 123 456.", phone('An'));
    const was = [s.data(mai), s.data(first)] as const;
    for (const id of [mai, first]) s.store.updateRecord(id, { ...s.data(id), phone: '0777' });
    const [set, choice] = s.items(thread) as [ChangeItem, ChangeItem];
    expect([set.stale, choice.stale, choice.ask!.options, choice.ask!.others]).toEqual([true, false, [second], [first]]);
    refuses(() => s.press(choice, 'apply', { choice: first }), 'record_changed');
    s.store.updateRecord(second, { ...s.data(second), phone: '0777' });
    expect(s.items(thread)[1]!.stale).toBe(true);
    s.store.updateRecord(mai, was[0]);
    s.store.updateRecord(first, was[1]);
    expect(s.items(thread).map(({ stale }) => stale)).toEqual([false, false]);
    expect(s.act(thread, 'apply').status).toBe('accepted');
  });

  test('a repeating task says so before it goes on to its next day', async () => {
    s.store.createRecords('default-tasks', [{ title: 'Water plants', due_date: '2026-12-23', repeat: 'every week' }, { title: 'Sweep floor' }]);
    const thread = s.chat();
    await s.send(thread, 'Water plants is done.', { changes: [say('field', 'Water plants', 'Done', 'done')] });
    await s.send(thread, 'Sweep floor is done.', { changes: [say('field', 'Sweep floor', 'Done', 'done')] });
    expect(s.items(thread).map(({ repeats }) => repeats)).toEqual([true, false]);
    expect(s.act(thread, 'apply').repeats).toBe(false);
  });

  test('status and done of a task stay in step', async () => {
    const [task, thread] = [add('default-tasks', { title: 'Sweep floor' }), s.chat()];
    await s.saved(thread, 'Status of Sweep floor is done.', { changes: [say('field', 'Sweep floor', 'Status', 'done')] });
    expect(s.data(task)).toMatchObject({ status: 'done', done: true });
    s.act(thread, 'undo');
    expect(s.data(task)).toMatchObject({ status: 'todo', done: false });
    // A task that is done is open again when somebody says so.
    s.store.updateRecord(task, { ...s.data(task), done: true });
    await s.saved(thread, 'Status of Sweep floor is todo.', { changes: [say('field', 'Sweep floor', 'Status', 'todo')] });
    expect(s.data(task)).toMatchObject({ status: 'todo', done: false });
  });
});

describe('everybody with the name is on the card', () => {
  const ask = async (name: string) => { const thread = s.chat(); await s.send(thread, `${name}'s phone is 0903 123 456.`, phone(name)); return s.items(thread)[0]!; };

  test('eight people are eight buttons, and a card says how many more there are', async () => {
    for (let index = 0; index < 8; index += 1) s.contact(`Lan ${'ABCDEFGH'[index]}o`);
    expect((await ask('Lan')).ask).toMatchObject({ options: { length: 8 } });
    s.store.createRecords('default-contacts', Array.from({ length: 95 }, () => ({ name: 'Lan' })));
    const { ask: many } = await ask('Lan');
    expect([many!.options.length, many!.more]).toEqual([100, 3]);
    const [linh, thread] = [s.contact('Linh'), s.chat()];
    await s.send(thread, 'Connect Lan with Linh', { changes: [say('link', 'Lan', '', 'Linh')] });
    expect(s.items(thread)[0]).toMatchObject({ ask: { more: 3 }, ops: [{ targetId: linh }] });
  });

  test('two of the same name come with what they do not share and when they were added', async () => {
    const [a, b] = [s.contact('Vy Dao', { email: 'vy@example.org', organisation: 'City Lab', note: 'x' }), s.contact('Vy Dao', { email: 'vy@example.org', organisation: 'Night School' })];
    expect((await ask('Vy Dao')).hints).toEqual({ [a]: 'City Lab · vy@example.org', [b]: 'Night School · vy@example.org' });
    const [c, d] = [s.contact('Vy Le'), s.contact('Vy Le')];
    const item = await ask('Vy Le');
    expect(item.hints).toEqual({ [c]: '', [d]: '' });
    expect(item.added).toEqual({ [c]: s.store.getRecord(c).createdAt, [d]: s.store.getRecord(d).createdAt });
  });

  test('somebody of that name whose record cannot be filled in is named, and the one that can is no certain one', async () => {
    const mai = s.contact('Mai Tran');
    // One has a phone field of its own, the other has none, and a place is nobody.
    const [team, club] = [dataset('Team', [['mobile', 'Phone'], ['organisation', 'Organisation']]), dataset('Club', [['birthday', 'Birthday']])];
    const [le, vu] = [add(team, { name: 'Mai Le' }), add(club, { name: 'Mai Vu' })];
    s.place('Mai');
    const item = await ask('Mai');
    expect(item).toMatchObject({ ask: { name: 'Mai', options: [mai] }, records: { [le]: { title: 'Mai Le' }, [vu]: { title: 'Mai Vu' } }, ops: [{ op: 'set', recordId: '?' }] });
    expect(item.ask!.others!.toSorted()).toEqual([le, vu].toSorted());
    expect(s.press(item, 'apply', { choice: mai }).status).toBe('accepted');
    // A whole name is one person's own.
    expect((await ask('Mai Le')).ops).toMatchObject([{ recordId: le, fields: [{ key: 'mobile' }] }]);
  });

  test('a whole name is certain unless somebody else has the same one', async () => {
    const [mai, club, thread] = [s.contact('Mai Tran'), dataset('Club', [['birthday', 'Birthday']]), s.chat()];
    const vu = add(club, { name: 'Mai Vu' });
    await s.send(thread, "Mai Tran's phone is 0903 123 456. Mai Tran's email is mai@clinic.example.", { changes: [...phone('Mai Tran').changes, say('field', 'Mai Tran', 'Email', 'mai@clinic.example')] });
    expect(s.items(thread)).toMatchObject([{ ask: null, ops: [{ recordId: mai }] }]);
    const same = add(club, { name: 'Mai Tran' });
    const again = s.chat();
    await s.send(again, "Mai Tran's email is mai@clinic.example.", { changes: [say('field', 'Mai Tran', 'Email', 'mai@clinic.example')] });
    expect(s.items(again)[0]!.ask).toMatchObject({ options: [mai], others: [same] });
    expect(s.items(again)[0]!.records[vu]).toBeUndefined();
  });

  test('a person who is called like a thing makes no question of it', async () => {
    const [jade, thread] = [s.place('Jade'), s.chat()];
    s.contact('Jade Tran');
    await s.send(thread, 'City of Jade is Hue.', { changes: [say('field', 'Jade', 'City', 'Hue')] });
    expect(s.items(thread)).toMatchObject([{ ask: null, ops: [{ recordId: jade }] }]);
  });

  test('a connection to a record of another organization than the one named says so', async () => {
    s.store.createCollection({ id: 'mind-organizations', name: 'Organizations', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
    s.store.createRecords('mind-organizations', [{ name: 'Kite Trust' }, { name: 'Reef Fund' }]);
    s.contact('Mai', { organisation: 'Reef Fund' }); s.contact('Linh', { organisation: 'Kite Trust' });
    const thread = s.chat();
    await s.send(thread, 'Connect Mai with Linh for Kite Trust', { changes: [say('link', 'Mai', '', 'Linh')] });
    expect(s.items(thread)).toMatchObject([{ status: 'open', reason: 'elsewhere' }]);
  });
});

describe('Undo leaves only what an edit could', () => {
  test('an end that would stand before a later start is refused, and nothing changes', async () => {
    const [trip, thread] = [add('default-events', { title: 'Trip', start_date: '2026-12-24', end_date: '2026-12-25' }), s.chat()];
    const { fields } = s.store.getCollection('default-events');
    const label = fields.find(({ key }) => key === 'end_date')!.label;
    await s.saved(thread, `${label} of Trip is 28 December 2026.`, { changes: [say('field', 'Trip', label, '28 December 2026')] });
    expect(s.data(trip).end_date).toBe('2026-12-28');
    s.store.updateRecord(trip, { ...s.data(trip), start_date: '2026-12-27' });
    const before = s.everything();
    refuses(() => s.act(thread, 'undo'), 'chat_change_changed');
    expect(s.everything()).toBe(before);
    s.store.updateRecord(trip, { ...s.data(trip), start_date: '2026-12-25' });
    s.act(thread, 'undo');
    expect(s.data(trip)).toMatchObject({ start_date: '2026-12-25', end_date: '2026-12-25' });
  });

  test('a record that was deleted is not brought back', async () => {
    const [mai, thread] = [s.contact('Mai'), s.chat()];
    await s.saved(thread, "Mai's phone is 0903 123 456.", phone());
    await s.saved(thread, 'Add a contact Bao', { changes: [say('record', 'Bao', 'Contacts')] });
    for (const gone of [mai, s.items(thread)[1]!.open!.id]) s.store.deleteRecord(gone);
    const before = s.everything();
    for (const at of [0, 1]) refuses(() => s.act(thread, 'undo', undefined, at), 'chat_change_changed');
    expect(s.everything()).toBe(before);
  });
});

test('deleting for good takes an open card along that only holds the name as a value', async () => {
  const thread = s.chat();
  s.contact('Mai'); s.contact('Linh');
  await s.send(thread, 'Mai now works at Magnolia House.', works('Mai', 'Magnolia House'));
  await s.send(thread, 'Linh now works at City Lab.', works('Linh', 'City Lab'));
  const eraser = new Eraser(s.temp.home, s.store, new RawStore(s.temp.home, s.store));
  const id = s.place('Magnolia House');
  eraser.erase(id, { token: eraser.plan(id).token, chats: [], backup: false });
  expect(s.items(thread).map(({ ops: [op] }) => op!.op === 'set' && op!.fields[0]!.after)).toEqual(['City Lab']);
});

test('the activity log says what a press did, card by card, and that records changed only when they did', async () => {
  const temp = temporaryHome();
  const app = openApp(temp.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const routes = withAudit(chatChangesRoutes(s.changes, null as never, (event) => app.audit.append(event)), app.audit, { log: () => {} }, () => undefined);
    const call = async (path: string, body: object) => dispatch(routes, new Request(`http://localhost/api/chat-changes/threads/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) as Promise<ChangeItem>;
    const press = (item: ChangeItem, action: string, body: object = {}) => call(`${item.threadId}/items/${item.id}/${action}`, { ...body, updatedAt: item.updatedAt });
    const lines: [string, string | null | undefined, string][] = [];
    let last = 0;
    const news = () => { lines.length = 0; for (const { id, action, entity, outcome } of app.audit.list({}).toReversed()) if (id > last) { last = id; lines.push([action, entity, outcome]); } return lines; };
    const [mai, linh, thread] = [s.contact('Mai'), s.contact('Linh'), s.chat()];
    const turn = await s.send(thread, "Hoa's phone is 0903 123 456. Bao's phone is 0911 222 333.", { changes: [...phone('Hoa').changes, ...phone('Bao', '0911 222 333').changes] });
    const button = { ref: crypto.randomUUID(), change: { do: 'connect', from: mai, to: linh } };
    const opened = await call(`${thread}/turns/${turn.id}/act`, button);
    await call(`${thread}/turns/${turn.id}/act`, button);
    const shown = await press(await press(opened, 'skip'), 'show');
    expect(news()).toEqual([['chat.card.opened', opened.id, 'accepted'], ['chat.card.away', opened.id, 'accepted'], ['chat.card.shown', opened.id, 'accepted']]);
    const saved = await press(shown, 'apply');
    await press(saved, 'apply');
    await press(saved, 'undo');
    expect(news()).toEqual([['chat.change.saved', opened.id, 'accepted'], ['chat.change.undone', opened.id, 'accepted']]);
    // Hoa and Bao were added meanwhile, so the first press changes one card and finds nothing left to write for the other.
    s.contact('Hoa', { phone: '0999 888 777' }); s.contact('Bao', { phone: '0911 222 333' });
    const [hoa, bao] = s.items(thread) as [ChangeItem, ChangeItem];
    const all = { action: 'apply', items: [hoa, bao].map(({ id, updatedAt }) => ({ id, updatedAt })) };
    await call(`${thread}/turns/${turn.id}/all`, all);
    expect(news()).toEqual([['chat.card.updated', hoa.id, 'accepted'], ['chat.card.updated', bao.id, 'accepted']]);
    await call(`${thread}/turns/${turn.id}/all`, all).catch(() => undefined);
    expect(news()).toEqual([['POST /api/chat-changes/threads/:threadId/turns/:turnId/all', null, 'learning_stale']]);
  } finally { app.close(); temp.cleanup(); }
});
