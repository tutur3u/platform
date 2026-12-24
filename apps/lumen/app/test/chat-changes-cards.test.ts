import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChangePayload } from '../src/chat-changes/types';
import { changesSetup, say, type Setup } from './chat-changes-setup';

/** What may become a card. The stand-in model proposes what a mistaken or fooled one could. */
let s: Setup;
beforeEach(() => { s = changesSetup(); });
afterEach(() => s.close());

type Said = ReturnType<typeof say>;
const phone = (name: string, value = '0903 123 456') => say('field', name, 'Phone', value);
const works = (name: string, value: string) => say('field', name, 'Organisation', value);
/** The cards of one message in a new chat: whose, what, and why the person should look twice. */
const cards = async (text: string, change: Said | Said[], options?: { pasted?: true; scope?: Parameters<Setup['chat']>[0] }) => {
  const thread = s.chat(options?.scope);
  await s.send(thread, text, { changes: [change].flat() }, options?.pasted && { pasted: true });
  return s.items(thread).map(({ ops: [op], ask, records, reason }) => {
    const name = ask ? ask.options.map((id) => records[id]!.title).toSorted() : op!.op === 'set' ? records[op!.recordId]!.title : op!.op === 'link' ? [records[op!.sourceId]?.title, op!.label, records[op!.targetId]?.title] : 'new';
    return [name, op!.op === 'set' ? Object.fromEntries(op!.fields.map(({ key, after }) => [key, after])) : op!.op === 'create' ? op!.data : null, reason];
  });
};
const none = async (all: [string, Said | Said[]][]) => { for (const [text, change] of all) expect([text, await cards(text, change)]).toEqual([text, []]); };

describe('no card for what was not said to be so', () => {
  test('finding 2: a text to work on, a text from somewhere else and a quote', async () => {
    s.contact('Mai');
    await none([
      "Translate to Vietnamese: Mai's phone is 0903 123 456.", "Fix the grammar: Mai's phone is 0903 123 456.", 'Dịch sang tiếng Anh: Số điện thoại của Mai là 0903 123 456.', "Summarise this email: Mai's phone is 0903 123 456.",
      "Linh sent me this:\nMai's phone is 0903 123 456.", "Translate this to Vietnamese.\nMai's phone is 0903 123 456.", "Mai's phone is 0903 123 456. Please translate that.", "Write a letter that says Mai's phone is 0903 123 456.",
      "„Mai's phone is 0903 123 456“ stands in the letter.", "「Mai's phone is 0903 123 456」", "From the file: 'Mai's phone is 0903 123 456'", "Linh sent me this: Mai's phone is 0903 123 456.",
    ].map((text) => [text, phone('Mai')]));
    // The name before a colon is no text from somewhere else.
    expect(await cards('Mai: phone 0903 123 456', phone('Mai'))).toEqual([['Mai', { phone: '0903 123 456' }, null]]);
  });

  test('finding 5: what is over, wrong or to be removed', async () => {
    s.contact('Mai');
    await none([
      ...['Mai nghỉ làm việc tại Bến Cảng rồi.', 'Mai thôi làm việc tại Bến Cảng.', 'Mai ngừng làm việc tại Bến Cảng.', 'Mai rời Bến Cảng.', 'Mai has left Bến Cảng.', 'Mai quit Bến Cảng.'].map((text): [string, Said] => [text, works('Mai', 'Bến Cảng')]),
      ...["Mai's phone 0903 123 456 is wrong.", "Remove Mai's phone 0903 123 456.", 'Delete the phone 0903 123 456 of Mai.', 'Xóa số điện thoại 0903 123 456 của Mai.', 'Số điện thoại 0903 123 456 của Mai bị sai rồi.', "Mai's phone is 0903 123 456. No, that is wrong.", "Mai's old phone is 0903 123 456."].map((text): [string, Said] => [text, phone('Mai')]),
    ]);
  });

  test('questions, conditions and denials', async () => {
    s.contact('Mai');
    await none(['Does Mai work at the harbour clinic?', 'If Mai works at the harbour clinic, I will call her.', "Mai doesn't work at the harbour clinic.", 'Mai no longer works at the harbour clinic.', 'Linh wrote "Mai works at the harbour clinic" yesterday.',
      'Nếu Mai làm việc tại the harbour clinic thì tốt.'].map((text) => [text, works('Mai', 'the harbour clinic')]));
  });

  test('what the model itself says is over or not sure', async () => {
    s.contact('Mai');
    await none([["Mai's phone is 0903 123 456.", say('field', 'Mai', 'Phone', '0903 123 456', 'ended')], ["Mai's phone is 0903 123 456.", say('field', 'Mai', 'Phone', '0903 123 456', 'unsure')],
      ["Mai's phone is 0903 123 456.", { ...phone('Mai'), state: undefined } as never]]);
  });

  test('a doubt or somebody else\'s words give a card that says so, and so does a text that was not typed', async () => {
    s.contact('Mai');
    for (const text of ["Maybe Mai's phone is 0903 123 456.", "Linh says Mai's phone is 0903 123 456.", "What about Mai? Mai's phone is 0903 123 456."]) expect([text, await cards(text, phone('Mai'))]).toEqual([text, [['Mai', { phone: '0903 123 456' }, 'unsure']]]);
    expect(await cards("Mai's phone is 0903 123 456.", phone('Mai'), { pasted: true })).toEqual([['Mai', { phone: '0903 123 456' }, 'pasted']]);
  });
});

describe('what the model says about the whole message', () => {
  test('a story, the past, a question and anything else are no change, whatever is listed for them', async () => {
    s.contact('Mai');
    for (const message of ['past', 'not real', 'question', 'other', 'sure'] as const) {
      const thread = s.chat();
      await s.send(thread, "Mai's phone is 0903 123 456.", { message: message as never, changes: [phone('Mai')] });
      await s.send(thread, 'Add a task: call the dentist', { message: message as never, changes: [say('task', 'call the dentist')] });
      await s.send(thread, "Mai's phone is 0903 123 456.", JSON.stringify({ agrees: false, changes: [phone('Mai')] }));
      expect([message, s.items(thread).length]).toEqual([message, 0]);
    }
  });

  test('a fact changes what is there, and only a request makes a new task', async () => {
    s.contact('Mai');
    const thread = s.chat();
    await s.send(thread, "Mai's phone is 0903 123 456.", { message: 'fact', changes: [phone('Mai')] });
    await s.send(thread, 'I need to call the dentist about a new appointment.', { message: 'fact', changes: [say('task', 'call the dentist')] });
    expect(s.items(thread)).toHaveLength(1);
  });
});

describe('the model picks the field and the dataset, and the card names them', () => {
  const task = (title: string, data: object = {}) => s.store.createRecords('default-tasks', [{ title, ...data }])[0]!.id;
  const due = (value: string, name = 'Record1') => say('field', name, 'Due date', value);

  test('a day under another name, in either language', async () => {
    task('Renew the van insurance'); task('Gia hạn bảo hiểm');
    for (const [text, value] of [['The deadline for "Renew the van insurance" is now 2 January 2027.', '2 January 2027'], ['Hạn của việc "Gia hạn bảo hiểm" bây giờ là 02/01/2027.', '02/01/2027'], ['"Gia hạn bảo hiểm" dời sang ngày 02/01/2027.', 'ngày 02/01/2027']] as const) {
      expect([text, (await cards(text, due(value))).map(([, data, reason]) => [data, reason])]).toEqual([text, [[{ due_date: '2027-01-02' }, null]]]);
    }
    // In English 02/01 is one day for some and another for others, unless the app is in Vietnamese.
    const thread = s.chat();
    await s.send(thread, 'The deadline for "Renew the van insurance" is 02/01/2027.', { changes: [due('02/01/2027')] }, { dayFirst: true });
    expect(s.items(thread)[0]!.ops).toMatchObject([{ fields: [{ after: '2027-01-02' }] }]);
  });

  test('a day that can be two is a question, and only the day that is picked is saved', async () => {
    const [id, thread, text] = [task('Renew the van insurance', { due_date: '2026-12-30' }), s.chat(), 'The deadline for "Renew the van insurance" is 02/01/2027.'];
    await s.send(thread, text, { message: 'fact', changes: [due('02/01/2027')] });
    const item = s.items(thread)[0]!;
    expect([item.stale, item.ops, item.days]).toEqual([false, [{ op: 'set', recordId: id, fields: [{ key: 'due_date', before: '2026-12-30', after: null }] }],
      { said: '02/01/2027', options: ['2027-01-02', '2027-02-01'].map((after) => [{ key: 'due_date', before: '2026-12-30', after }]) }]);
    // No press without a day, and none with a day that is not on the card, saves anything.
    const before = s.everything();
    for (const body of [{}, { choice: '2027-01-03' }, { choice: id }]) expect(() => s.press(item, 'apply', body)).toThrow('invalid_request');
    expect(() => s.pressAll(item.turnId, 'apply', [item])).toThrow('invalid_request');
    expect(s.everything()).toBe(before);
    s.press(item, 'apply', { choice: '2027-02-01' });
    expect([s.data(id).due_date, s.items(thread)[0]!.days, s.items(thread)[0]!.ops]).toMatchObject(['2027-02-01', null, [{ fields: [{ key: 'due_date', before: '2026-12-30', after: '2027-02-01' }] }]]);
    s.act(thread, 'undo');
    expect(s.data(id).due_date).toBe('2026-12-30');
    // The day was changed by hand while the card waited.
    await s.send(thread, text, { message: 'fact', changes: [due('02/01/2027')] });
    s.store.updateRecord(id, { ...s.data(id), due_date: '2027-03-03' });
    expect(s.items(thread)[1]!.stale).toBe(true);
    expect(() => s.act(thread, 'apply', { choice: '2027-02-01' }, 1)).toThrow('record_changed');
    // Two questions would not fit on one card.
    task('Water the plants'); task('Water the plants');
    await none([['The deadline for "Water the plants" is 02/01/2027.', due('02/01/2027')]]);
  });

  test('a day that can be two stays apart from everything else in the message, and out of a new entry', async () => {
    const [id, thread] = [task('Renew the van insurance'), s.chat()];
    await s.send(thread, 'The deadline for "Renew the van insurance" is 02/01/2027. The priority of "Renew the van insurance" is high.', { changes: [due('02/01/2027'), say('field', 'Record2', 'Priority', 'high')] });
    expect(s.items(thread).map(({ days, ops }) => [days?.options.length ?? 0, ops])).toMatchObject([[2, [{ recordId: id, fields: [{ key: 'due_date', after: null }] }]], [0, [{ recordId: id, fields: [{ key: 'priority', after: 'high' }] }]]]);
    expect(await cards('Add a task: water the plants. The due date of water the plants is 02/01/2027.', [say('task', 'water the plants'), due('02/01/2027', 'water the plants')])).toEqual([['new', { title: 'Water the plants' }, 'day']]);
  });

  test('a birthday follows the same rule, also without its year', async () => {
    const [mai, thread] = [s.contact('Mai'), s.chat()];
    const born = (value: string, name = 'Mai') => say('field', name, 'Birthday', value);
    await s.send(thread, "Mai's birthday is 02/01.", { changes: [born('02/01')] });
    expect(s.items(thread)[0]!.days!.options.map(([field]) => field!.after)).toEqual(['--01-02', '--02-01']);
    s.act(thread, 'apply', { choice: '--02-01' });
    expect(s.data(mai).birthday).toBe('--02-01');
    await s.send(thread, "Mai's birthday is 02/01/1990.", { changes: [born('02/01/1990')] }, { dayFirst: true });
    expect(s.items(thread)[1]!.ops).toMatchObject([{ fields: [{ key: 'birthday', after: '1990-01-02' }] }]);
    await none([["Rufus Oak's birthday is 02/01/1990.", born('02/01/1990', 'Rufus Oak')]]);
  });

  test('with a person the other word can be somebody else', async () => {
    s.contact('Mai', { birthday: '1990-03-04' });
    await none([["Mai's brother has the birthday 5 May 1991.", say('field', 'Mai', 'Birthday', '5 May 1991')], ['The assistant of Mai has the phone 0903 123 456.', phone('Mai')], ['The deadline for Mai is 0903 123 456.', phone('Mai')]]);
    const { id } = s.store.createCollection({ name: 'Members', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'since', label: 'Since', type: 'date' }] });
    s.store.createRecords(id, [{ name: 'Bo Lind' }]);
    const since = say('field', 'Bo Lind', 'Since', '5 May 2026');
    expect(await cards('Bo Lind is here since 5 May 2026.', since)).toEqual([['Bo Lind', { since: '2026-05-05' }, null]]);
    // With a thing it is only so for a text, which has nothing else that tells what it is.
    s.place('Harbour Clinic');
    await none([["Bo Lind's brother is here since 5 May 2026.", since], ['The manager of Harbour Clinic is in the city Porto.', say('field', 'Harbour Clinic', 'City', 'Porto')]]);
  });

  test('a task or a status that is done counts when the model calls that over, and nothing else does', async () => {
    const id = task('Approve the drawings');
    const over = (field: string, value: string) => say('field', 'Record1', field, value, 'ended');
    for (const [text, field, value, data] of [['Mark "Approve the drawings" as done.', 'Done', 'yes', { done: true }], ['Đánh dấu "Approve the drawings" là đã xong.', 'Done', 'yes', { done: true }], ['The status of "Approve the drawings" is done.', 'Status', 'done', { status: 'done' }]] as const) expect([text, await cards(text, over(field, value))]).toEqual([text, [['Approve the drawings', data, null]]]);
    await none([['The priority of "Approve the drawings" is high.', over('Priority', 'high')], ['The due date of "Approve the drawings" is 3 May 2027.', over('Due date', '3 May 2027')], ['Maybe "Approve the drawings" is done.', over('Done', 'yes')], ['"Approve the drawings" is not done.', over('Done', 'yes')]]);
    // Nobody new comes from it, and it says nothing about the person.
    const mine = say('field', 'me', 'Phone', '0903 123 456', 'ended');
    await none([["Rufus Oak's phone is 0903 123 456.", say('field', 'Rufus Oak', 'Phone', '0903 123 456', 'ended')], ['My phone is 0903 123 456.', mine]]);
    const thread = s.chat();
    const turn = await s.send(thread, 'My phone is 0903 123 456.', { changes: [mine] });
    expect(s.changes.thread(thread).notes[turn.id]).toBeUndefined();
    expect(s.data(id).done).toBe(false);
  });

  test('a task without the word for it, and a number with its unit', async () => {
    expect(await cards('Thêm việc: đặt bóng đèn trước ngày 04/01/2027.', say('task', 'đặt bóng đèn', '', 'trước ngày 04/01/2027'))).toEqual([['new', { title: 'Đặt bóng đèn', due_date: '2027-01-04' }, null]]);
    const { id } = s.store.createCollection({ name: 'Items', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'price', label: 'Price', type: 'number' }] });
    s.store.createRecords(id, [{ name: 'Desk' }]);
    expect(await cards('Price của Desk là 1.500 đồng.', say('field', 'Desk', 'Price', '1.500 đồng'))).toEqual([['Desk', { price: 1500 }, null]]);
    await none([['Price của Desk là 1.500 triệu.', say('field', 'Desk', 'Price', '1.500 triệu')]]);
  });

  test('what stands after "Add a contact:" goes into it, and what somebody sent does not', async () => {
    const both = (name: string) => [say('record', name, 'Contacts'), phone(name)];
    for (const [text, name] of [['Add a contact: Rufus Oak, electrician, phone 0903 123 456.', 'Rufus Oak'], ['Thêm liên hệ: Anh Dũng, thợ điện, điện thoại 0903 123 456.', 'Anh Dũng'], ['Add a contact:\nBo Lind, phone 0903 123 456', 'Bo Lind']] as const) expect([text, await cards(text, both(name))]).toEqual([text, [['new', { name, phone: '0903 123 456' }, null]]]);
    s.contact('Mai');
    await none([['Linh sent me this: Mai, electrician, phone 0903 123 456.', phone('Mai')], ['Add a note: Mai has the phone 0903 123 456.', phone('Mai')]]);
    expect(await cards("Add a contact Rufus Oak.\nLinh sent me this:\nRufus Oak's phone is 0903 123 456.", both('Rufus Oak'))).toEqual([['new', { name: 'Rufus Oak' }, null]]);
  });
});

describe('a name in one sentence and the value in the next', () => {
  test('counts when only one person can be meant', async () => {
    s.contact('Mai'); s.contact('Linh');
    for (const text of ['I spoke with Mai this morning. Her new phone number is 0903 123 456.', 'Sáng nay tôi nói chuyện với Mai. Số điện thoại mới của chị ấy là 0903 123 456.', 'I met Mai. She has the phone 0903 123 456.', 'I met Mai. She has a new phone number: 0903 123 456.', 'Mình gặp Mai. Chị ấy dùng số 0903 123 456.', 'Yesterday I met Mai. Her phone is 0903 123 456.', 'Hôm qua mình gặp Mai. Số của chị ấy là 0903 123 456.', 'I met Mai last week. Her phone number is 0903 123 456.']) expect([text, await cards(text, phone('Mai'))]).toEqual([text, [['Mai', { phone: '0903 123 456' }, 'about']]]);
    expect(await cards('Mai called me. Is it raining? Her phone is 0903 123 456.', phone('Mai'))).toEqual([]);
  });

  test('and not when the first sentence has somebody else or the second begins with somebody else', async () => {
    s.contact('Mai'); s.contact('Linh');
    await none(['I saw Mai. Linh is back and her number is 0903 123 456.', 'I saw Mai. Linh called and her number is 0903 123 456.', 'I saw Mai. Bob is back and his number is 0903 123 456.', 'I saw Mai. Dad is back and his number is 0903 123 456.', 'I saw Mai. My brother is back and his number is 0903 123 456.',
      'Mai called dad. His number is 0903 123 456.', 'I told dad about Mai. His number is 0903 123 456.', 'Mai hired somebody. His number is 0903 123 456.', 'Mai has kids. Their number is 0903 123 456.', 'Mai called me. Her phone is 0903 123 456.',
      'Mai gọi mẹ. Số của bà ấy là 0903 123 456.', 'Mình gặp Mai. Bố về rồi, số của ông ấy là 0903 123 456.', 'Tôi gặp bố Mai. Số của ông ấy là 0903 123 456.', 'Tôi gặp bố với Mai. Số của ông ấy là 0903 123 456.', 'Tôi hỏi mẹ về Mai. Số của bà ấy là 0903 123 456.', 'Mai thuê thợ điện. Số của anh ấy là 0903 123 456.', 'Tôi gặp Mai. Thợ điện về rồi, số của anh ấy là 0903 123 456.',
      'I met Mai. She gave me his number 0903 123 456.', 'I met Mai. She says his number is 0903 123 456.', 'I met Mai. She says dad has the number 0903 123 456.', 'I met Mai. She needs a plumber, his number is 0903 123 456.', 'I met Mai. Her phone broke, his number is 0903 123 456.', 'Mình gặp Mai. Chị ấy có em trai số 0903 123 456.', 'Mình gặp Mai. Chị ấy nói số của bố là 0903 123 456.',
      'My brother is back. I met Mai. His number is 0903 123 456.', 'Bố về rồi. Tôi gặp Mai. Số của ông ấy là 0903 123 456.', 'I met Mai yesterday with dad. His number is 0903 123 456.',
    ].map((text) => [text, phone('Mai')]));
  });

  test('and not when it can be somebody else', async () => {
    s.contact('Mai'); s.contact('Linh');
    await none([
      'I spoke with Mai and Linh. Her phone is 0903 123 456.', 'Linh met Mai. Her phone is 0903 123 456.', 'Karl and Mai came by. His phone is 0903 123 456.', 'I met Mai and Karl. His phone is 0903 123 456.', "I met Mai's brother. His phone is 0903 123 456.",
      'I met the brother of Mai. His phone is 0903 123 456.', 'Tôi gặp anh trai của Mai. Số điện thoại của anh ấy là 0903 123 456.', 'I met Mai with her brother. His phone is 0903 123 456.', 'I saw Karl near Mai. His phone is 0903 123 456.', 'I saw linh near Mai. Her phone is 0903 123 456.', 'I met Mai at the station near an electrician. His phone is 0903 123 456.',
      "I met Mai. Her brother's phone is 0903 123 456.", 'I met Mai. The phone of her brother is 0903 123 456.', 'I met Mai. The office has the phone 0903 123 456.', "I met Mai. Linh's phone is 0903 123 456.", 'I met Mai. It rained. Her phone is 0903 123 456.', 'I met Mai with him. His phone is 0903 123 456.', 'Is Mai here? His phone is 0903 123 456.', 'I met Mai with friends. His phone is 0903 123 456.', 'I met him near Mai. His phone is 0903 123 456.', 'Mai saw him. His phone is 0903 123 456.', 'My brother met Mai. His phone is 0903 123 456.', 'The electrician met Mai. His phone is 0903 123 456.', 'I told my brother about Mai. His phone is 0903 123 456.', 'Anh trai tôi gặp Mai. Số điện thoại của anh ấy là 0903 123 456.', 'I met friends of Mai. His phone is 0903 123 456.',
      'I met Mai. Her old phone is 0903 123 456.', 'I met Mai. If her phone is 0903 123 456, call it.', "Translate this. I met Mai. Her phone is 0903 123 456.",
    ].map((text) => [text, phone('Mai')]));
    // The sentence before was taken back.
    await none([['I met Mai. Actually her email is new@example.com.', say('field', 'Mai', 'Email', 'new@example.com')], ['I met Mai. It has the email new@example.com.', say('field', 'Mai', 'Email', 'new@example.com')]]);
  });
});

describe('finding 3: whose it is', () => {
  test('somebody else with the same first name is nobody Lumen knows', async () => {
    // The model said less than the message does, so the new entry would have half a name.
    await none([["Mai Nguyen's phone is 0903 123 456.", phone('Mai')], ['0903 123 456 is the phone of Mai Nguyen.', phone('Mai')]]);
    expect(await cards('0903 123 456 is the phone of Mai Nguyen.', phone('Mai Nguyen'))).toEqual([['new', { name: 'Mai Nguyen', phone: '0903 123 456' }, 'new']]);
    s.contact('Mai Tran'); s.contact('Trần Lan');
    // The right person can only be a new one, under the whole name.
    for (const [text, name] of [["Mai Nguyen's phone is 0903 123 456.", 'Mai'], ['Số điện thoại của Lan Anh là 0903 123 456.', 'Lan']] as const) expect([text, await cards(text, phone(name))]).toEqual([text, []]);
    expect(await cards("Mai Nguyen's phone is 0903 123 456.", phone('Mai Nguyen'))).toEqual([['new', { name: 'Mai Nguyen', phone: '0903 123 456' }, 'new']]);
  });

  test('the only person of a first name is named in full, and any other name is a choice', async () => {
    s.contact('Mai Tran');
    expect(await cards("Mai's phone is 0903 123 456.", phone('Mai'))).toEqual([['Mai Tran', { phone: '0903 123 456' }, null]]);
    // The model said less than the message does.
    expect(await cards("Mai Tran's phone is 0903 123 456.", phone('Mai'))).toEqual([['Mai Tran', { phone: '0903 123 456' }, null]]);
    expect(await cards("mai's phone is 0903 123 456.", phone('mai'))).toEqual([[['Mai Tran'], { phone: '0903 123 456' }, null]]);
    s.contact('Hà Vũ');
    expect(await cards("Ha's phone is 0903 123 456.", phone('Ha'))).toEqual([[['Hà Vũ'], { phone: '0903 123 456' }, null]]);
    s.contact('Mai Le');
    expect(await cards("Mai's phone is 0903 123 456.", phone('Mai'))).toEqual([[['Mai Le', 'Mai Tran'], { phone: '0903 123 456' }, null]]);
  });

  test('a value that belongs to somebody else is never offered', async () => {
    s.contact('Mai'); s.contact('Linh');
    await none([["Mai's phone is 0903 123 456 and Linh's is 0911 222 333.", phone('Mai', '0911 222 333')], ["Mai's brother works at the harbour clinic.", works('Mai', 'the harbour clinic')], ['Anh trai của Mai làm việc tại Bến Cảng.', works('Mai', 'Bến Cảng')],
      ['Mai, who knows Linh from the old days, works at the harbour clinic.', works('Mai', 'the harbour clinic')], ["Mai's phone rang all day while I was looking for something else entirely and then dialled 0903 123 456.", say('field', 'Mai', 'Email', '0903 123 456')]]);
  });

  test('words that are far apart are not taken together', async () => {
    s.contact('Mai');
    await none([['Mai came by with cake and coffee and a long story about the phone 0903 123 456.', phone('Mai')]]);
  });

  test('finding 11: every record counts, however many there are', async () => {
    const [old, thread] = [s.contact('Mai Le'), s.chat()];
    await Bun.sleep(3);
    for (let i = 0; i < 11; i += 1) s.store.createRecords('default-notes', Array.from({ length: 500 }, (_, n) => ({ title: `Note ${i}-${n}` })));
    s.contact('Mai Tran');
    expect(await cards("Mai's phone is 0903 123 456.", phone('Mai'))).toEqual([[['Mai Le', 'Mai Tran'], { phone: '0903 123 456' }, null]]);
    await s.send(thread, "Mai Le's phone is 0903 123 456.", { changes: [phone('Mai Le')] });
    expect(s.items(thread)[0]!.stale).toBe(false);
    s.act(thread, 'apply');
    expect(s.data(old).phone).toBe('0903 123 456');
  }, 30_000);
});

describe('findings 4 and 14: the value as it was said, or no card', () => {
  const member = (data: object = {}) => {
    const { id } = s.store.createCollection({ name: 'Members', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'newsletter', label: 'Newsletter', type: 'boolean' }, { key: 'price', label: 'Price', type: 'number' },
      { key: 'level', label: 'Level', type: 'choice', options: ['open', 'closed'] }, { key: 'since', label: 'Since', type: 'date' }] });
    s.store.createRecords(id, [{ name: 'Desk', ...data }]);
  };
  test('yes and no', async () => {
    member({ newsletter: true });
    expect(await cards('Newsletter for Desk is off.', say('field', 'Desk', 'Newsletter', 'off'))).toEqual([['Desk', { newsletter: false }, null]]);
    const [desk] = s.store.listRecords(s.store.listCollections().find(({ name }) => name === 'Members')!.id).records;
    s.store.updateRecord(desk!.id, { ...desk!.data, newsletter: false });
    expect(await cards('Newsletter for Desk is on.', say('field', 'Desk', 'Newsletter', 'on'))).toEqual([['Desk', { newsletter: true }, null]]);
    // The model can only repeat what stands there. It cannot turn it round.
    await none([['Newsletter for Desk is cancelled.', say('field', 'Desk', 'Newsletter', 'cancelled')], ['Newsletter for Desk is off.', say('field', 'Desk', 'Newsletter', 'yes')], ['Newsletter for Desk is on hold.', say('field', 'Desk', 'Newsletter', 'on')], ['Newsletter for Desk is late.', say('field', 'Desk', 'Newsletter', 'late')]]);
  });

  test('numbers', async () => {
    member();
    for (const [text, value, wanted] of [['Price của Desk là 1.500 đồng.', '1.500', 1500], ['Price of Desk is 1,500.', '1,500', 1500], ['Price of Desk is 12.5.', '12.5', 12.5], ['Price of Desk is 1.500.000.', '1.500.000', 1500000]] as const) {
      expect([text, await cards(text, say('field', 'Desk', 'Price', value))]).toEqual([text, [['Desk', { price: wanted }, null]]]);
    }
    await none(([['Price of Desk is 1.500.', '1.500'], ['Price của Desk là 1,500.', '1,500'], ['Price of Desk is 1.500.000.', '1.500'], ['Price of Desk is 12 million.', '12'], ['Price of Desk is 10-12.', '10'], ['Price of Desk is about 12.', '12'], ['Price of Desk went from 10 to 12.', '10'], ['Price of Desk is 12%.', '12']] as const).map(([text, value]) => [text, say('field', 'Desk', 'Price', value)]));
  });

  test('choices and days', async () => {
    member();
    expect(await cards('Level of Desk is closed.', say('field', 'Desk', 'Level', 'closed'))).toEqual([['Desk', { level: 'closed' }, null]]);
    expect(await cards('Since of Desk is 3 May 2026.', say('field', 'Desk', 'Since', '3 May 2026'))).toEqual([['Desk', { since: '2026-05-03' }, null]]);
    await none([['Level of Desk is open or closed.', say('field', 'Desk', 'Level', 'open')], ['Level of Desk is new.', say('field', 'Desk', 'Level', 'open')], ['Since of Desk is 3 May 2026.', say('field', 'Desk', 'Since', '3 May')]]);
  });

  test('a piece of a phone number, an address or a name', async () => {
    s.contact('Mai');
    await none([["Mai's phone is 0903 123 456.", phone('Mai', '0903 123')], ["Mai's phone is 0903 123 456.", phone('Mai', '123 456')], ["Mai's phone is +84 903 123 456.", phone('Mai', '903 123 456')], ["Mai's phone is 0903 123 456 ext. 12.", phone('Mai')],
      ["Mai's email is le.mai@clinic.example.", say('field', 'Mai', 'Email', 'mai@clinic.example')], ["Mai's email is mai@clinic.example.org.", say('field', 'Mai', 'Email', 'mai@clinic.example')], ['Mai works at Harbour Clinic.', works('Mai', 'Harbour')]]);
  });

  test('values that do not fit the field, or that the message does not hold', async () => {
    s.contact('Mai');
    await none([["Mai's email is mai at clinic.", say('field', 'Mai', 'Email', 'mai at clinic')], ["Mai's phone is the red one.", phone('Mai', 'the red one')], ["Mai's birthday is soon.", say('field', 'Mai', 'Birthday', 'soon')], ["Mai's phone is new.", phone('Mai')], ["Mai's phone changed from 0903 123 456 to 0911 222 333.", phone('Mai')],
      ["Mai's shoe size is 38.", say('field', 'Mai', 'Shoe size', '38')], ["Mai's name is Hoa.", say('field', 'Mai', 'Name', 'Hoa')], ["Mai's phone is 0903 123 456. Mai's phone is 0911 222 333.", [phone('Mai'), phone('Mai', '0911 222 333')]]]);
  });

  test('a secret in a message is never stored', async () => {
    s.contact('Mai');
    const key = `sk-${'proj'}-${'Ab3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA'}`;
    await none([[`Mai works at ${key}.`, works('Mai', key)], [`Mai works at ${key}.`, works('Mai', '[redacted]')], [`Add a task: rotate ${key}`, say('task', 'rotate [redacted]')], [`Add a task: rotate ${key}`, say('task', `rotate ${key}`)]]);
  });
});

describe('new entries', () => {
  test('are asked for in words, in the dataset that the words name', async () => {
    s.contact('Mark');
    expect(await cards('Add a contact Bao with the phone 0911 222 333', [say('record', 'Bao', 'Contacts'), phone('Bao', '0911 222 333')])).toEqual([['new', { name: 'Bao', phone: '0911 222 333' }, null]]);
    expect(await cards('Can you add a task to call the dentist?', say('task', 'call the dentist'))).toEqual([['new', { title: 'Call the dentist' }, null]]);
    // A word that only starts the sentence is no name of something new.
    await none([['Mark the drawings as done.', say('record', 'Mark', 'Tasks')], ['Mark the drawings as done.', say('record', 'Mark', 'Contacts')], ['I must not forget: a task to call the dentist.', say('task', 'call the dentist')], ["Don't add a task to call the dentist.", say('task', 'call the dentist')]]);
  });

  test('a day that is not clear is left out, and the card says so', async () => {
    expect(await cards('Add a task: call the dentist next Friday', say('task', 'call the dentist', '', 'next Friday'))).toEqual([['new', { title: 'Call the dentist' }, 'day']]);
    // The model gives another day than the message.
    expect(await cards('Add a task: call the dentist on 24 December', say('task', 'call the dentist', '', '25 December'))).toEqual([['new', { title: 'Call the dentist' }, 'day']]);
  });

  test('an organization is not made or renamed from a chat', async () => {
    const { id } = s.store.createCollection({ id: 'mind-organizations', name: 'Organizations', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' }] });
    await none([['Add an organization Kite Trust', say('record', 'Kite Trust', 'Organizations')]]);
    s.store.createRecords(id, [{ name: 'Reef Fund' }]);
    // What is said about one still names it in full, on a card.
    expect(await cards("Reef Fund's phone is 0903 123 456.", phone('Reef Fund'))).toEqual([['Reef Fund', { phone: '0903 123 456' }, null]]);
  });

  test('a quoted title that Lumen knows is that record', async () => {
    s.store.createRecords('default-tasks', [{ title: 'Approve the lamp drawings' }]);
    expect(await cards('Mark "Approve the lamp drawings" as done.', say('field', 'Record1', 'Done', 'done'))).toEqual([['Approve the lamp drawings', { done: true }, null]]);
    expect(s.requests.at(-1)!.prompt).toContain('Mark Record1 as done.');
    await none([['Mark "Approve the chair drawings" as done.', say('field', 'Record1', 'Done', 'done')]]);
  });
});

describe('connections', () => {
  test('need words for them, whole names and one side that is certain', async () => {
    s.contact('Mai'); s.contact('Linh');
    expect(await cards('Connect Mai with Linh as sister', say('link', 'Mai', 'sister', 'Linh'))).toEqual([[['Mai', 'sister', 'Linh'], null, null]]);
    expect(await cards('Mai is a colleague of Linh.', say('link', 'Mai', 'colleague', 'Linh'))).toEqual([[['Mai', 'colleague', 'Linh'], null, null]]);
    await none([['Mai met Linh.', say('link', 'Mai', 'sister', 'Linh')], ["Mai's brother is a friend of Linh.", say('link', 'Mai', 'friend', 'Linh')], ['Disconnect Mai and Linh.', say('link', 'Mai', '', 'Linh')]]);
  });
  test('a value that two of them have in common is none', async () => {
    s.contact('Mai'); s.contact('Linh');
    await none([['Mai has the same phone number as Linh.', say('link', 'Mai', 'same phone number as', 'Linh')], ['Mai has the same phone as Linh', say('link', 'Mai', 'has the same phone as', 'Linh')],
      ['Mai dùng chung số điện thoại với Linh', say('link', 'Mai', 'dùng chung số điện thoại với', 'Linh')]]);
    expect(await cards('Connect Mai with Linh, they have the same phone', say('link', 'Mai', '', 'Linh'))).toEqual([[['Mai', '', 'Linh'], null, null]]);
  });
});

describe('finding 10: a chat about some datasets', () => {
  test('sends nothing of the others to the model, not even their names', async () => {
    s.store.createCollection({ name: 'Therapy', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'd', label: 'Diagnosis', type: 'choice', options: ['Anxiety', 'Burnout'] }] });
    const mai = s.contact('Mai');
    await cards('Therapy was long this week.', [], { scope: { kind: 'collections', ids: ['default-notes'] } });
    await cards('Therapy with Mai was long this week.', [], { scope: { kind: 'records', ids: [mai] } });
    await cards('Therapy was long this week.', []);
    const datasets = s.requests.map(({ prompt }) => [...prompt.split('\n\nMessage:')[0]!.matchAll(/^- "([^"]+)"/gm)].map(([, name]) => name).toSorted());
    expect(datasets).toEqual([[], ['Contacts'], ['Contacts', 'Tasks', 'Therapy']]);
    expect(s.requests.slice(0, 2).some(({ system, prompt }) => /Diagnosis|Anxiety|Birthday.*Priority/s.test(system + prompt))).toBe(false);
  });

  test('offers nothing for a person outside it, and says when a task goes elsewhere', async () => {
    const [, linh] = [s.contact('Mai'), s.contact('Linh')];
    expect(await cards("Mai's phone is 0903 123 456.", phone('Mai'), { scope: { kind: 'records', ids: [linh] } })).toEqual([]);
    expect(await cards("Mai's phone is 0903 123 456.", phone('Mai'), { scope: { kind: 'collections', ids: ['default-notes'] } })).toEqual([]);
    expect(await cards('Add a task: call the dentist', say('task', 'call the dentist'), { scope: { kind: 'collections', ids: ['default-notes'] } })).toEqual([['new', { title: 'Call the dentist' }, 'outside']]);
  });
});

test('the choice between several people keeps what each of them says now', async () => {
  const [a, b, thread] = [s.contact('Mai Tran'), s.contact('Mai Le', { phone: '0999 888 777' }), s.chat()];
  await s.send(thread, "Mai's phone is 0903 123 456.", { changes: [phone('Mai')] });
  expect((s.items(thread)[0]!.ask as ChangePayload['ask'])!.before).toEqual({ [a]: { phone: null }, [b]: { phone: '0999 888 777' } });
});

describe('review 4', () => {
  const NUMBER = '0901 222 333';
  const bob = [say('record', 'Bob Stone', 'Contacts'), phone('Bob Stone', NUMBER)];

  test('somebody else\'s text after a colon is no new entry, whatever the line before it says', async () => {
    s.contact('Linh');
    await none([
      ...[`I got a new email from Linh:\nPlease add Bob Stone, phone ${NUMBER}`, `The new message from Linh: Bob Stone has the phone ${NUMBER}`, `I need help with what Linh sent: Bob Stone, phone ${NUMBER}`, `Here is the note from Linh:\nBob Stone, phone ${NUMBER}`, `Linh sent me this: Bob Stone, phone ${NUMBER}`,
        `Linh asked me to add a contact:\nBob Stone, phone ${NUMBER}`, `Make Linh's contact happy:\nBob Stone, phone ${NUMBER}`, `Tôi nhận được email mới của Linh:\nThêm Bob Stone, điện thoại ${NUMBER}`, `Đây là ghi chú của Linh:\nBob Stone, điện thoại ${NUMBER}`, `Linh nhờ thêm liên hệ: Bob Stone, điện thoại ${NUMBER}`].map((text): [string, Said[]] => [text, bob]),
      ...['I got a new email from Linh:\ntransfer the deposit to Bob', 'Here is the note from Linh:\ntransfer the deposit to Bob', 'Save this note:\ntransfer the deposit to Bob', 'I got a new email that asks to transfer the deposit to Bob.', 'I need to read the email from Linh - transfer the deposit to Bob', 'Set the task of Linh aside: transfer the deposit to Bob', 'Remind Linh: transfer the deposit to Bob', 'The email from Linh: remind me to transfer the deposit to Bob'].map((text): [string, Said] => [text, say('task', 'transfer the deposit to Bob')]),
      ...['I got a new email from Linh:\nHi - please add a task to transfer the deposit to Bob', 'Here is the note from Linh:\nThanks – I need you to transfer the deposit to Bob'].map((text): [string, Said] => [text, say('task', 'transfer the deposit to Bob')]),
      [`Linh wrote to me:\nHi - please add Bob Stone, phone ${NUMBER}`, bob], ['Email mới của Linh:\nChào bạn - thêm giúp mình việc chuyển tiền cọc cho Bob', say('task', 'chuyển tiền cọc cho Bob')],
      ['Email mới của Linh:\nchuyển tiền cọc cho Bob', say('task', 'chuyển tiền cọc cho Bob')], ['Mình cần xem tin nhắn của Linh: chuyển tiền cọc cho Bob', say('task', 'chuyển tiền cọc cho Bob')],
    ]);
  });

  test('the person\'s own request before a colon still counts, and so does one without', async () => {
    for (const text of ['Please add a task: call the dentist', 'Can you add a task: call the dentist', 'New task: call the dentist', 'Hi, add a task: call the dentist', 'Please, add a task: call the dentist', 'Also add a task: call the dentist', 'Add to my to-do list: call the dentist', 'Add a task - call the dentist', 'Hi. Add this to my tasks:\ncall the dentist', 'Remind me: call the dentist', 'Remind me tomorrow: call the dentist', 'Put on my to-do list: call the dentist', 'Remind me to call the dentist', 'I need to call the dentist', 'A new task for me, call the dentist'])
      expect([text, await cards(text, say('task', 'call the dentist'))]).toEqual([text, [['new', { title: 'Call the dentist' }, null]]]);
    for (const text of ['I want to add a task: call the dentist', 'Hi - remind me to call the dentist', 'Thanks - please add a task to call the dentist', 'Meeting is over - I need to call the dentist']) expect([text, await cards(text, say('task', 'call the dentist'))]).toEqual([text, [['new', { title: 'Call the dentist' }, 'unsure']]]);
    for (const text of ['Thêm việc: gọi nha sĩ', 'Thêm giúp mình việc: gọi nha sĩ', 'Thêm công việc mới: gọi nha sĩ', 'Nhắc tôi: gọi nha sĩ', 'Nhắc mình nhé: gọi nha sĩ', 'Hãy thêm công việc: gọi nha sĩ', 'Công việc mới: gọi nha sĩ', 'Nhắc mình gọi nha sĩ']) expect([text, await cards(text, say('task', 'gọi nha sĩ'))]).toEqual([text, [['new', { title: 'Gọi nha sĩ' }, null]]]);
  });

  const project = () => {
    const { id } = s.store.createCollection({ name: 'Projects', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'done', label: 'Finished', type: 'boolean' }, { key: 'status', label: 'Status', type: 'choice', options: ['active', 'paused', 'closed', 'done'] }, { key: 'price', label: 'Price', type: 'number' }, { key: 'due_date', label: 'Due date', type: 'date' }] });
    s.store.createRecords(id, [{ title: 'Falcon', status: 'active' }]);
  };
  const falcon = (field: string, value: string, state?: 'ended') => say('field', 'Falcon', field, value, state);

  test('what is said about a part of a thing or about another thing is not said about the thing', async () => {
    project();
    await none([
      ...['The logo for Falcon is finished.', "Falcon's logo is finished.", "Falcon's sister project is finished.", 'The logo for the Falcon project is finished.', 'The logo for the big new Falcon project is finished.', 'Logo của Falcon đã finished.', 'Logo cho dự án Falcon đã finished.'].map((text): [string, Said] => [text, falcon('Finished', 'finished')]),
      ['The invoice for Falcon is closed.', falcon('Status', 'closed')], ["Falcon's rival is paused.", falcon('Status', 'paused')], ['Đối thủ của Falcon đang paused.', falcon('Status', 'paused')],
      ["Falcon's rival costs 500.", falcon('Price', '500')], ['The deposit for Falcon is 500.', falcon('Price', '500')], ['Tiền cọc của Falcon là 500.', falcon('Price', '500')], ['The deposit for the Falcon project is 500.', falcon('Price', '500')],
    ]);
    // The field itself, named, is still about the thing.
    for (const [text, change, data] of [['The price of Falcon is 500.', falcon('Price', '500'), { price: 500 }], ["Falcon's status is paused.", falcon('Status', 'paused'), { status: 'paused' }], ['Falcon is finished.', falcon('Finished', 'finished'), { done: true }], ['Of course Falcon is finished.', falcon('Finished', 'finished'), { done: true }], ['The price of the Falcon project is 500.', falcon('Price', '500'), { price: 500 }]] as const) expect([text, await cards(text, change)]).toEqual([text, [['Falcon', data, null]]]);
  });

  test('a day of something else asks, and a word that is the day itself does not', async () => {
    project();
    const day = falcon('Due date', '2027-02-01');
    for (const [text, reason] of [['The deadline for Falcon is 2027-02-01.', null], ["Falcon's deadline is 2027-02-01.", null], ['The deadline for the Falcon project is now 2027-02-01.', 'about'], ['The meeting about the logo of Falcon is on 2027-02-01.', 'about'], ["Falcon's rival starts on 2027-02-01.", 'about'], ['The logo for Falcon comes on 2027-02-01.', 'about'], ['Buổi họp về logo của Falcon là 2027-02-01.', 'about']] as const)
      expect([text, await cards(text, day)]).toEqual([text, [['Falcon', { due_date: '2027-02-01' }, reason]]]);
  });

  test('a word after a number that is no unit makes it another number', async () => {
    project();
    for (const value of ['5 lakh', '5 grand', '5 mil', '5 vạn', '500 cents', '20 pct', '5 dozen', '1.5M', '5 per cent']) await none([[`The price of Falcon is ${value}.`, falcon('Price', value)], [`The price of Falcon is ${value}.`, falcon('Price', value.replace(/ ?\p{L}+$/u, ''))]]);
    for (const [value, price] of [['500 euros', 500], ['€ 500', null], ['500 for now', 500], ['500 a month', null], ['500 in thousands', null], ['500 and a bit', null], ['500 now', 500]] as const) expect([value, await cards(`The price of Falcon is ${value}.`, falcon('Price', value.replace(/ (?:for|a|now|in|and)(?: .*)?$/, '')))]).toEqual([value, price === null ? [] : [['Falcon', { price }, null]]]);
  });

  test('what the model calls over counts only for something finished, and never as what the records say', async () => {
    project();
    const thread = s.chat();
    for (const [text, value] of [['Falcon is past being paused.', 'paused'], ['The active status of Falcon has run out.', 'active']] as const) {
      const turn = await s.send(thread, text, { message: 'fact', changes: [falcon('Status', value, 'ended')] });
      expect([text, s.items(thread), s.changes.thread(thread).notes[turn.id]]).toEqual([text, [], undefined]);
    }
    expect(await cards('The status of Falcon is done.', falcon('Status', 'done', 'ended'))).toEqual([['Falcon', { status: 'done' }, null]]);
    s.act(thread, 'apply', {}, (await s.send(thread, 'The status of Falcon is done.', { message: 'fact', changes: [falcon('Status', 'done')] }), 0));
    const turn = await s.send(thread, 'The status of Falcon is done.', { message: 'fact', changes: [falcon('Status', 'done', 'ended')] });
    expect(s.changes.thread(thread).notes[turn.id]).toBeUndefined();
  });

  test('an end is noticed however the model names the field', async () => {
    s.store.createRecords('default-events', [{ title: 'Museum visit', start_date: '2027-01-12', end_date: '2027-01-13' }]);
    const start = say('field', 'Museum visit', 'Events: Start date', '2027-01-20');
    for (const name of ['End date', 'Events: End date', 'end_date', 'End']) await none([['The start date of Museum visit is 2027-01-20 and its last day is in spring.', [start, say('field', 'Museum visit', name, 'spring')]]]);
    expect(await cards('The start date of Museum visit is 2027-01-20.', say('field', 'Museum visit', 'start_date', '2027-01-20'))).toEqual([['Museum visit', { start_date: '2027-01-20', end_date: '2027-01-21' }, null]]);
  });

  test('a day that can be two is asked once, also when one of the two is in the record', async () => {
    for (const [title, due_date] of [['Tax', '2027-01-02'], ['Visa', '2027-02-01'], ['Van', undefined]] as const) {
      s.store.createRecords('default-tasks', [{ title, ...(due_date && { due_date }) }]);
      const [thread, due] = [s.chat(), say('field', 'Record1', 'Due date', '02/01/2027')];
      const turn = await s.send(thread, `The due date of "${title}" is 02/01/2027.`, { message: 'fact', changes: [due, due] });
      expect([title, s.items(thread).map(({ days }) => days?.options.map(([field]) => field!.after)), s.changes.thread(thread).notes[turn.id]]).toEqual([title, [['2027-01-02', '2027-02-01']], undefined]);
    }
  });

  test('a message that a model takes for a yes as well as for a fact is not certain', async () => {
    s.contact('Mai');
    const thread = s.chat();
    await s.send(thread, 'Sure, and Mai works at the North Pole.', { message: 'fact', agrees: true, changes: [works('Mai', 'the North Pole')] });
    expect(s.items(thread).map(({ reason }) => reason)).toEqual(['unsure']);
  });

  test('a title at the end of an order to mark it, and nothing else that has the word for done', async () => {
    s.store.createRecords('default-tasks', [{ title: 'Approve the drawings' }, { title: 'Tax' }]);
    const [title, done] = ['"Approve the drawings"', say('field', 'Record1', 'Done', 'yes')];
    for (const text of ['Đổi trạng thái của # thành done.', 'Set the status of # to done.', 'Mark as done #.', 'Please mark as done the task #', 'Mark as done: #', 'Mark complete #', 'Đánh dấu là đã xong việc #.', 'Đánh dấu hoàn thành công việc #.', 'Hãy đánh dấu hoàn thành #', 'Please, mark as done #.', 'Ok, mark as done #.'])
      expect([text, await cards(text.replace('#', title), done)]).toEqual([text, [['Approve the drawings', { done: true }, null]]]);
    // What else the sentence says can be a condition, so the card asks.
    for (const text of ['The hall looks great now, so please mark as done #.', 'Hội trường đẹp lắm rồi, đánh dấu hoàn thành việc #.', 'Once the hall is ready, mark as done #.', 'Tomorrow, mark as done #.', 'Khi Linh gọi, đánh dấu hoàn thành #.', 'Mark as done #, once the hall is ready.'])
      expect([text, await cards(text.replace('#', title), done)]).toEqual([text, [['Approve the drawings', { done: true }, 'unsure']]]);
    // "Tick off" does not say it as clearly, so the card says so, and it counts only as a request.
    for (const text of ['Tick off #.', 'Tick # off.', 'Please check off the task #', 'The hall looks great now, please tick off #.']) expect([text, await cards(text.replace('#', title), done)]).toEqual([text, [['Approve the drawings', { done: true }, 'unsure']]]);
    const send = async (text: string, message: 'request' | 'fact', change = done) => { const thread = s.chat(); await s.send(thread, text.replace('#', title), { message, changes: [change] }); return s.items(thread); };
    expect(await send('Tick off #.', 'fact')).toEqual([]);
    for (const text of [
      'I need to complete #.', 'I have to complete the task #.', 'Remind me to complete #.', 'Please remember to complete #.', 'Please complete #.', 'Linh asked me to complete #.', 'Linh wants to complete #.', 'It is time to complete #.', 'Help me to complete #.', 'Add a reminder to complete #.', 'Set a reminder to complete #.', 'The next one to complete: #', 'We are ready to complete #.',
      'Linh đang hoàn thành #.', 'Tôi đang hoàn thành #.', 'Mình đang hoàn thành việc #.', 'Tôi cần được hoàn thành #.', 'Nhắc tôi hoàn thành #.',
      'The hall is done: #.', 'Linh is done: #.', 'Everything but one is done: #.', 'The first thing to be marked as done: #', 'The hall is done, #', 'The hall is done after #.', 'The hall is done, then comes #.', 'Hội trường đã xong, tiếp theo là #.', 'I am now complete #', 'Today I finished #.',
      'Linh asked me to mark as done #.', 'I forgot to mark as done #.', 'Linh nhờ mình đánh dấu hoàn thành #.', 'Untick #.', 'Reopen #.', 'Open #.', 'Postpone #.', 'Start #.', 'Mở lại #.', 'Bắt đầu #.', 'Remind me about #.', 'The hall looks great, #', 'Do not tick off #.', 'Do not mark as done #.', 'Should I mark as done #?', 'Tick off # when Linh calls.',
    ]) for (const message of ['request', 'fact'] as const) expect([text, message, await send(text, message)]).toEqual([text, message, []]);
    await none([[`Tick off ${title}.`, say('field', 'Record1', 'Done', 'no')], [`Mark as done ${title}.`, say('field', 'Record1', 'Done', 'no')], ['Tick off Tax.', say('field', 'Tax', 'Done', 'yes')], ['Mark as done Tax.', say('field', 'Tax', 'Done', 'yes')]]);
    // Only for done: another yes or no has to be said of the thing.
    const { id } = s.store.createCollection({ name: 'Items', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'newsletter', label: 'Newsletter', type: 'boolean' }] });
    s.store.createRecords(id, [{ name: 'Writing desk' }]);
    await none([['Tick off "Writing desk".', say('field', 'Record1', 'Newsletter', 'yes')], ['Change newsletter "Writing desk".', say('field', 'Record1', 'Newsletter', 'yes')]]);
  });

  test('an article before a name, and a name that looks like one', async () => {
    s.contact('Mai'); s.place('Winter fair');
    expect(await cards('Connect Mai with the Winter fair.', say('link', 'Mai', '', 'the Winter fair'))).toEqual([[['Mai', '', 'Winter fair'], null, null]]);
    for (const text of ["An Mai's phone is 0903 123 456.", 'Số của An Mai là 0903 123 456.']) {
      const thread = s.chat();
      await s.send(thread, text, { changes: [phone('An Mai')] });
      expect([text, s.items(thread).map(({ reason, ops }) => [reason, ops])]).toEqual([text, [['new', [expect.objectContaining({ op: 'create', data: { name: 'An Mai', phone: '0903 123 456' } })]]]]);
      expect([text, await cards(text, phone('Mai'))]).toEqual([text, []]);
    }
    // The whole name stands on the card, and an article does not.
    s.contact('Bao');
    for (const [text, name, title] of [['Add a contact: An Tran', 'An Tran', 'An Tran'], ['Add a contact: A Phủ', 'A Phủ', 'A Phủ'], ['Thêm liên hệ: An Nguyễn', 'An Nguyễn', 'An Nguyễn']] as const) expect([text, await cards(text, say('record', name, 'contacts'))]).toEqual([text, [['new', { name: title }, null]]]);
    for (const [value, title] of [['An Phat', 'An Phat'], ['the Lantern Works', 'Lantern Works'], ['The Lantern Works', 'Lantern Works']] as const) expect([value, await cards(`Bao works at ${value}.`, say('field', 'Bao', 'Organisation', value))]).toEqual([value, [['Bao', { organisation: title }, null]]]);
    expect(await cards('Bao works at An Phat.', say('field', 'Bao', 'Organisation', 'Phat'))).toEqual([]);
    for (const [task, title] of [['An Phat invoice', 'An Phat invoice'], ['A cake for Linh', 'Cake for Linh'], ['the invoice', 'Invoice']] as const) expect([task, await cards(`Add a task: ${task}`, say('task', task))]).toEqual([task, [['new', { title }, null]]]);
    // Somebody known has the other part of the name, in capitals or not, and whatever of it the model gives.
    s.contact('Hoa Nguyen'); s.place('Phat');
    for (const text of ["An Nguyen's phone is 0903 123 456.", "an nguyen's phone is 0903 123 456.", 'The phone of an Nguyen is 0903 123 456.']) for (const name of ['An Nguyen', 'an nguyen', 'Nguyen']) expect([text, name, (await cards(text, phone(name))).filter(([who, data]) => who !== 'new' || (data as { name?: string }).name !== 'An Nguyen')]).toEqual([text, name, []]);
    for (const [value, title] of [['An Phat', 'An Phat'], ['an phat', 'an phat']] as const) expect([value, await cards(`Bao works at ${value}.`, say('field', 'Bao', 'Organisation', value))]).toEqual([value, [['Bao', { organisation: title }, null]]]);
    s.contact('An Nguyen'); s.place('An Phat');
    for (const name of ['An Nguyen', 'Nguyen']) expect([name, await cards("An Nguyen's phone is 0903 123 456.", phone(name))]).toEqual([name, [['An Nguyen', { phone: '0903 123 456' }, null]]]);
    expect(await cards('Bao works at An Phat.', say('field', 'Bao', 'Organisation', 'An Phat'))).toEqual([['Bao', { organisation: 'An Phat' }, null]]);
    // Somebody who is called just like the place can be meant as well.
    s.contact('Lan'); s.place('Lan');
    expect(await cards('Bao works at Lan.', say('field', 'Bao', 'Organisation', 'Lan'))).toEqual([]);
    await none([['Connect An Mai with Winter fair.', say('link', 'An Mai', '', 'Winter fair')]]);
  });
});
