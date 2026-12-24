import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import type { RawChange } from '../src/chat-changes/reader';
import { localToday } from '../src/domain/repeat-records';
import { NO_YES, planChat, planReply } from './plan-card-setup';
import { say } from './chat-changes-setup';

type Steps = Record<string, string>[];
let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(false, true); });
afterEach(() => { setSystemTime(); at.close(); });

const read = (changes: RawChange[], message = 'fact') => ({ message, agrees: false, changes });
const phone = (value: string, name = 'Mai') => say('field', name, 'Phone', value);
const setPhone = (value: string): Steps => [{ do: 'edit', record: '1', field: 'Phone', value }];
/** A message whose two readings say the same: one change of the phone of Mai, who is the first record the plan may see. */
const tell = async (message: string, value: string, mai: string, { steps = setPhone(value), changes = [phone(value)], ...options }: { steps?: Steps; changes?: RawChange[] } & Parameters<typeof at.talk>[3] = {}) => {
  const chat = at.chat();
  await at.talk(chat, message, [read(changes), planReply(steps)], { used: [mai], ...options });
  return at.service.thread(chat);
};
const shape = ({ items, plans }: Awaited<ReturnType<typeof tell>>) => [...items.map(({ status, atOnce }) => atOnce ? `${status} at once` : status), ...plans.map(({ status }) => `plan ${status}`)];

describe('a small change that is certain is saved at once', () => {
  test('one value goes into its field, with a line that has Undo', async () => {
    const mai = at.contact('Mai');
    const before = at.everything();
    const { items: [item] } = await tell("Mai's phone is 555 0100", '555 0100', mai);
    expect(item).toMatchObject({ status: 'accepted', atOnce: true, ops: [{ op: 'set', recordId: mai, fields: [{ key: 'phone', before: null, after: '555 0100' }] }] });
    expect(at.data(mai).phone).toBe('555 0100');
    expect(at.told).toEqual([['chat.change.saved', item!.id]]);
    expect(at.timeline.read(mai).entries[0]).toMatchObject({ chat: { threadId: item!.threadId } });
    const back = at.service.act(item!.threadId, item!.id, 'undo', { updatedAt: item!.updatedAt });
    expect(back.status).toBe('undone');
    expect(at.data(mai).phone ?? null).toBeNull();
    expect(at.plans.saved()).toEqual([]);
    expect(at.everything()).not.toBe(before);
  });
  test('another value takes its place, both are named, and the old one stays in the history', async () => {
    const mai = at.contact('Mai', { phone: '555 0100' });
    const { items: [item] } = await tell("Mai's phone is now 555 0144", '555 0144', mai);
    expect(item).toMatchObject({ status: 'accepted', atOnce: true, ops: [{ fields: [{ key: 'phone', before: '555 0100', after: '555 0144' }] }] });
    expect(at.versions(mai).map(({ data }) => data.phone)).toContain('555 0100');
    at.service.act(item!.threadId, item!.id, 'undo', { updatedAt: item!.updatedAt });
    expect(at.data(mai).phone).toBe('555 0100');
  });
  test('a new entry with what was said of it', async () => {
    const chat = at.chat();
    await at.talk(chat, 'Add a task: call the dentist on Friday', [read([say('task', 'call the dentist'), say('field', 'call the dentist', 'Due date', 'Friday')], 'request'), planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'call the dentist' }, { do: 'edit', record: 'n1', field: 'Due date', value: 'Friday' }])]);
    const { items } = at.service.thread(chat);
    expect(items).toMatchObject([{ status: 'accepted', atOnce: true, ops: [{ op: 'create', data: { title: 'Call the dentist' } }] }]);
    const tasks = () => at.store.links.titlesInOrder('default-tasks');
    expect(tasks()).toHaveLength(1);
    at.service.act(chat, items[0]!.id, 'undo', { updatedAt: items[0]!.updatedAt });
    expect(tasks()).toHaveLength(0);
  });
  test('one connection', async () => {
    const [mai, linh] = [at.contact('Mai'), at.contact('Linh')];
    const chat = at.chat();
    await at.talk(chat, 'Connect Mai with Linh', [read([say('link', 'Mai', '', 'Linh')], 'request'), planReply([{ do: 'connect', record: '1', to: '2' }])], { used: [mai, linh] });
    const { items } = at.service.thread(chat);
    expect(items).toMatchObject([{ status: 'accepted', atOnce: true, ops: [{ op: 'link' }] }]);
    expect(at.relationships.forRecord(mai)).toHaveLength(1);
    at.plans.undo(items[0]!.id);
    expect(at.relationships.forRecord(mai)).toHaveLength(0);
  });
  test('in Vietnamese as well', async () => {
    expect(shape(await tell('Số điện thoại của Mai là 555 0100', '555 0100', at.contact('Mai')))).toEqual(['accepted at once']);
  });
  test('"tomorrow" is the day after the message, also when it is read after midnight', async () => {
    const day = new Date(); day.setHours(23, 59, 50, 0);
    setSystemTime(day);
    const next = new Date(day); next.setDate(next.getDate() + 1);
    const chat = at.chat();
    await at.talk(chat, 'Remind me to call Linh tomorrow', [() => { setSystemTime(new Date(day.getTime() + 30_000)); return JSON.stringify(read([say('task', 'call Linh'), say('field', 'call Linh', 'Due date', 'tomorrow')], 'request')); }, planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'call Linh' }, { do: 'edit', record: 'n1', field: 'Due date', value: 'tomorrow' }])]);
    const { items } = at.service.thread(chat);
    expect(items).toMatchObject([{ status: 'accepted', atOnce: true, ops: [{ data: { due_date: localToday(next) } }] }]);
  });
  test('Undo is in the activity too, also when the chat is gone, and works once', async () => {
    const mai = at.contact('Mai', { phone: '555 0100' });
    const { items: [item] } = await tell("Mai's phone is now 555 0144", '555 0144', mai);
    expect(at.plans.saved()).toMatchObject([{ id: item!.id, steps: 1, records: [{ id: mai }] }]);
    at.plans.undo(item!.id);
    expect(at.service.thread(item!.threadId).items[0]).toMatchObject({ status: 'undone' });
    expect(at.data(mai).phone).toBe('555 0100');
    const once = at.everything();
    at.plans.undo(item!.id);
    at.service.act(item!.threadId, item!.id, 'undo', { updatedAt: item!.updatedAt });
    expect(at.everything()).toBe(once);
    const { items: [second] } = await tell("Mai's phone is now 555 0155", '555 0155', mai);
    at.chats.remove(second!.threadId);
    at.plans.undo(second!.id);
    expect(at.data(mai).phone).toBe('555 0100');
  });
  test('a value that somebody changed since is not taken back', async () => {
    const mai = at.contact('Mai');
    const { items: [item] } = await tell("Mai's phone is 555 0100", '555 0100', mai);
    at.store.changeRecord(mai, { phone: '555 0199' }, { phone: '555 0100' });
    expect(() => at.plans.undo(item!.id)).toThrow();
    expect(() => at.service.act(item!.threadId, item!.id, 'undo', { updatedAt: item!.updatedAt })).toThrow();
    expect(at.data(mai).phone).toBe('555 0199');
  });
});

describe('everything else waits for a press', () => {
  /** Nothing was written, whatever became of the message. */
  const waits = async (work: () => Promise<unknown>) => { const before = at.everything(); await work(); expect(at.everything()).toBe(before); expect(at.told).toEqual([]); };

  test('while the setting is off, and in the public version until somebody turns it on', async () => {
    const mai = at.contact('Mai');
    at.service.saveSettings({ atOnce: false });
    await waits(async () => expect(shape(await tell("Mai's phone is 555 0100", '555 0100', mai))).toEqual(['open']));
    const open = planChat(false, false);
    try {
      expect(open.service.settings()).toEqual({ on: true, atOnce: false });
      expect(open.service.saveSettings({ atOnce: true })).toEqual({ on: true, atOnce: true });
      expect(at.make(undefined, true).settings()).toEqual({ on: true, atOnce: false });
      expect(() => open.service.saveSettings({})).toThrow();
    } finally { open.close(); }
  });
  test('a text that was not typed as a whole', async () => {
    const mai = at.contact('Mai');
    await waits(() => tell("Mai's phone is 555 0100", '555 0100', mai, { typed: false }));
  });
  test('a quote, a "not", an "if", a question, and words that are taken back', async () => {
    const mai = at.contact('Mai');
    for (const message of ['Linh said "Mai\'s phone is 555 0100"', "Mai's phone is 555 0100, \"call me\"", "Mai's phone is not 555 0100", "If Mai's phone is 555 0100, call her", "Is Mai's phone 555 0100?", "Mai's phone is 555 0100. No, wait.", "Mai's phone is 555 0100, I don't know her email", "Số điện thoại của Mai không phải là 555 0100"])
      await waits(() => tell(message, '555 0100', mai));
  });
  test('a language in which Lumen does not know a "not"', async () => {
    const mai = at.contact('Mai');
    await waits(() => tell('Das Telefon von Mai ist jetzt wohl kaum 555 0100', '555 0100', mai));
  });
  test('a yes to an offer', async () => {
    const mai = at.contact('Mai');
    const chat = at.chat();
    await at.talk(chat, 'Who is Mai?', [read([], 'question'), '{"change":false}'], { answer: 'Only a name so far. Shall I add her phone, 555 0100?', used: [mai] });
    await waits(() => at.talk(chat, "Yes, Mai's phone is 555 0100", [{ message: 'fact', agrees: true, changes: [phone('555 0100')] }, planReply(setPhone('555 0100'))], { used: [mai] }));
  });
  test('two changes, whether one or both readings see them', async () => {
    const mai = at.contact('Mai');
    const both = "Mai's phone is 555 0100 and her email is mai@example.com";
    const email = { do: 'edit', record: '1', field: 'Email', value: 'mai@example.com' };
    await waits(() => tell(both, '555 0100', mai, { changes: [phone('555 0100'), say('field', 'Mai', 'Email', 'mai@example.com')], steps: [...setPhone('555 0100'), email] }));
    await waits(() => tell(both, '555 0100', mai, { steps: [...setPhone('555 0100'), email] }));
    await waits(() => tell(both, '555 0100', mai, { changes: [phone('555 0100'), say('field', 'Mai', 'Email', 'mai@example.com')] }));
    // One of them cannot be made, so something is left out.
    await waits(() => tell(both, '555 0100', mai, { changes: [phone('555 0100'), say('field', 'Mai', 'Shoe size', '39')] }));
  });
  test('a plan that says something else, or cannot be read', async () => {
    const mai = at.contact('Mai'); const linh = at.contact('Linh');
    await waits(() => tell("Mai's phone is 555 0100", '555 0100', mai, { steps: [{ do: 'edit', record: '1', field: 'Phone', value: '555 0' }] }));
    await waits(() => tell("Mai's phone is 555 0100", '555 0100', mai, { steps: [{ do: 'edit', record: '2', field: 'Phone', value: '555 0100' }], used: [mai, linh] }));
    await waits(() => tell("Mai's phone is 555 0100", '555 0100', mai, { steps: [] }));
    const chat = at.chat();
    await waits(() => at.talk(chat, "Mai's phone is 555 0100", [read([phone('555 0100')]), 'nonsense'], { used: [mai] }));
    expect(shape(at.service.thread(chat))).toEqual(['open']);
  });
  test('a plan that had to leave something out', async () => {
    const mai = at.contact('Mai');
    await waits(async () => expect(shape(await tell("Mai's phone is 555 0100 now", '555 0100', mai, { steps: [...setPhone('555 0100'), { do: 'edit', record: '1', field: 'Shoe size', value: '39' }] }))).toEqual(['open']));
  });
  test('a title that one of the readings cut short', async () => {
    const chat = at.chat();
    await waits(() => at.talk(chat, 'Add a task: call the dentist about the crown', [read([say('task', 'call the dentist')], 'request'), planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'call the dentist about the crown' }])]));
  });
  test('a name that two records have', async () => {
    const mai = at.contact('Mai Tran'); at.contact('Mai Le');
    await waits(() => tell("Mai's phone is 555 0100", '555 0100', mai));
  });
  test('a value that may be one more, and a field that has several', async () => {
    const mai = at.contact('Mai', { phone: '555 0100' });
    for (const message of ['Mai also has the phone 555 0144', "Mai's work phone is 555 0144", "Mai's second phone is 555 0144", 'Mai còn có số điện thoại khác là 555 0144', 'Số điện thoại cơ quan của Mai là 555 0144']) await waits(() => tell(message, '555 0144', mai));
    const linh = at.contact('Linh', { phone: '555 0100, 555 0101' });
    await waits(() => tell("Linh's phone is now 555 0144", '555 0144', linh, { changes: [phone('555 0144', 'Linh')] }));
  });
  test('a record or a connection that somebody changed after the message was sent', async () => {
    const [mai, linh] = [at.contact('Mai', { phone: '555 0100' }), at.contact('Linh')];
    const chat = at.chat();
    const during = (work: () => void, reply: string) => () => { work(); return reply; };
    await at.talk(chat, "Mai's phone is now 555 0155", [read([phone('555 0155')]), during(() => at.store.changeRecord(mai, { phone: '555 0199' }, { phone: '555 0100' }), planReply(setPhone('555 0155')))], { used: [mai] });
    expect(at.data(mai).phone).toBe('555 0199');
    await at.talk(chat, "Linh's phone is 555 0166", [read([phone('555 0166', 'Linh')]), during(() => at.store.changeRecord(linh, { phone: '555 0177' }, { phone: null }), planReply(setPhone('555 0166')))], { used: [linh] });
    expect(at.data(linh).phone).toBe('555 0177');
    // Somebody ends a connection while Lumen reads. The same message is saved at once when nothing happens meanwhile.
    const [bao, hoa] = [at.contact('Bao'), at.contact('Hoa')];
    const link = at.link(bao, hoa, 'sister');
    await at.talk(at.chat(), 'Connect Bao with Hoa', [during(() => at.relationships.remove(link.id, link.updatedAt), JSON.stringify(read([say('link', 'Bao', '', 'Hoa')], 'request'))), planReply([{ do: 'connect', record: '1', to: '2' }])], { used: [bao, hoa] });
    expect(at.relationships.forRecord(bao)).toHaveLength(0);
    expect(at.told).toEqual([]);
    // What was changed before the message is no obstacle.
    expect(shape(await tell("Mai's phone is now 555 0155", '555 0155', mai))).toEqual(['accepted at once']);
    await at.talk(at.chat(), 'Connect Bao with Hoa', [read([say('link', 'Bao', '', 'Hoa')], 'request'), planReply([{ do: 'connect', record: '1', to: '2' }])], { used: [bao, hoa] });
    expect(at.relationships.forRecord(bao)).toHaveLength(1);
  });
  test('two readings that do not agree on who is who', async () => {
    for (const [record, to, links] of [['1', '2', 1], ['2', '1', 0]] as const) {
      at.close(); at = planChat(false, true);
      const [mai, linh] = [at.contact('Mai'), at.contact('Linh')];
      await at.talk(at.chat(), 'Mai is the mother of Linh', [read([say('link', 'Mai', 'mother', 'Linh')]), planReply([{ do: 'connect', record, to, value: 'mother' }])], { used: [mai, linh] });
      expect([record, at.relationships.forRecord(mai).length]).toEqual([record, links]);
    }
  });
  test('a workplace, which is a connection too', async () => {
    const mai = at.contact('Mai');
    await waits(() => tell('Mai works at Harbour Clinic', '', mai, { changes: [say('field', 'Mai', 'Organisation', 'Harbour Clinic')], steps: [{ do: 'edit', record: '1', field: 'Organisation', value: 'Harbour Clinic' }] }));
  });
  test('a name that only says who to connect, which one reading or both take for the value of a field', async () => {
    const [office] = [at.place('Office'), at.contact('Linh')];
    const city = { changes: [say('field', 'Office', 'City', 'Linh')], steps: [{ do: 'edit', record: '1', field: 'City', value: 'Linh' }] };
    await waits(() => tell('Connect Office with Linh', '', office, city));
    await waits(() => tell('Connect Office with Linh', '', office, { ...city, steps: [...city.steps, { do: 'connect', record: '1', to: 'Linh' }] }));
  });
  test('a repeating task that is done, which moves to its next day', async () => {
    const task = at.task('Water the plants', { due_date: '2026-12-24', repeat: 'weekly' });
    await waits(() => tell('Water the plants is done', '', task, { changes: [say('field', 'Water the plants', 'Done', 'yes')], steps: [{ do: 'edit', record: '1', field: 'Done', value: 'yes' }] }));
    const once = at.task('Call the dentist');
    expect(shape(await tell('Call the dentist is done', '', once, { changes: [say('field', 'Call the dentist', 'Done', 'yes')], steps: [{ do: 'edit', record: '1', field: 'Done', value: 'yes' }] }))).toEqual(['accepted at once']);
  });
  test('models that make no plans', async () => {
    for (const [local, provider] of [[true, 'openai'], [false, 'fixture']] as const) {
      const other = planChat(local, true);
      try {
        const mai = other.contact('Mai'); const chat = other.chat();
        await other.talk(chat, "Mai's phone is 555 0100", [read([phone('555 0100')]), planReply(setPhone('555 0100'))], { used: [mai], provider });
        expect(other.service.thread(chat).items).toMatchObject([{ status: 'open' }]);
        expect(other.data(mai).phone ?? null).toBeNull();
      } finally { other.close(); }
    }
  });
  test('a change that cannot be written, which stays on its card', async () => {
    const mai = at.contact('Mai');
    at.store.db.run("CREATE TEMP TRIGGER refuse BEFORE INSERT ON meta WHEN NEW.key LIKE 'setting.plan.saved.%' BEGIN SELECT RAISE(ABORT, 'full'); END");
    await waits(async () => expect(shape(await tell("Mai's phone is 555 0100", '555 0100', mai))).toEqual(['open']));
  });
  test('a message that was answered before, whatever came after it', async () => {
    const mai = at.contact('Mai');
    const chat = at.chat();
    await at.talk(chat, 'Hello', [read([], 'other'), NO_YES, planReply([], false)], { used: [mai] });
    await waits(() => at.talk(chat, 'Thanks', [read([phone('555 0100')], 'fact'), planReply(setPhone('555 0100'))], { used: [mai] }));
  });
});
