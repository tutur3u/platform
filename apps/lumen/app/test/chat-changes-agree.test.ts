import { describe, expect, test } from 'bun:test';
import { agree, atOnce, type Moment } from '../src/chat-changes/at-once';
import type { ChangeOp, ChangePayload } from '../src/chat-changes/types';
import { ownWords, type Sentence } from '../src/chat-changes/words';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import type { PlanStep } from '../src/plan-card/types';
import { say } from './chat-changes-setup';

const edit = (more: object = {}) => ({ id: 'a', do: 'edit', recordId: 'mai', field: 'phone', before: null, after: '555 0100', ...more }) as unknown as PlanStep;
const add = (data: object, more: object = {}) => ({ id: 'a', do: 'add', collectionId: 'default-tasks', data, ...more }) as unknown as PlanStep;
const connect = (more: object = {}) => ({ id: 'a', do: 'connect', from: 'mai', to: 'linh', label: 'sister', ...more }) as unknown as PlanStep;
const set: ChangeOp = { op: 'set', recordId: 'mai', fields: [{ key: 'phone', before: null, after: '555 0100' }] };
const link: ChangeOp = { op: 'link', sourceId: 'mai', targetId: 'linh', label: 'sister' };
const create: ChangeOp = { op: 'create', collectionId: 'default-tasks', data: { title: 'Call the dentist', due_date: '2026-12-25' } };
const same = (op: ChangeOp, ...steps: PlanStep[]) => agree({ ops: [op] }, steps);

describe('a plan and a single change agree', () => {
  test('only when they say exactly the same', () => {
    expect([same(set, edit()), same(link, connect()), same({ ...link, label: '' }, connect({ from: 'linh', to: 'mai', label: '' })), same(create, add({ title: 'call the dentist', due_date: '2026-12-25' }))]).toEqual([true, true, true, true]);
    for (const step of [edit({ recordId: 'linh' }), edit({ field: 'email' }), edit({ after: '555 0101' }), connect(), add({ title: 'Mai' })]) expect(same(set, step)).toBe(false);
    for (const step of [connect({ from: 'linh', to: 'mai' }), connect({ to: 'nam' }), connect({ label: 'aunt' }), edit()]) expect(same(link, step)).toBe(false);
    for (const step of [add({ title: 'Call the dentist' }), add({ title: 'Call the dentist', due_date: '2026-12-26' }), add({ title: 'Call the dentist', due_date: '2026-12-25', priority: 'high' }),
      add({ title: 'Call the dentist about the crown', due_date: '2026-12-25' }), add({ title: 'Call the dentist', due_date: '2026-12-25' }, { collectionId: 'default-notes' })]) expect(same(create, step)).toBe(false);
  });
  test('with nothing besides', () => {
    expect([same(set), same(set, edit(), edit({ id: 'b', field: 'email', after: 'mai@example.com' })), same(link, connect(), edit()), same(create, add({ title: 'Call the dentist', due_date: '2026-12-25' }), connect())]).toEqual([false, false, false, false]);
    expect(agree({ ops: [set, link] }, [edit()])).toBe(false);
    expect(agree({ ops: [] }, [])).toBe(false);
  });
  test('and nothing that is not from the person', () => {
    for (const more of [{ unsure: true }, { of: 'answer' }, { origin: ['note'] }]) expect([same(set, edit(more)), same(link, connect(more))]).toEqual([false, false]);
    expect(same(set, edit({ source: { recordId: 'linh', field: 'phone' } }))).toBe(false);
    expect(same(create, add({ title: 'Call the dentist', due_date: '2026-12-25' }, { sources: { due_date: { recordId: 'linh', field: 'birthday' } } }))).toBe(false);
  });
});

describe('a single change may be saved at once', () => {
  const contacts = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-contacts')!;
  const fields = [...contacts.fields, { key: 'about', label: 'About', type: 'longtext' as const }, { key: 'boss', label: 'Boss', type: 'relation' as const }, { key: 'partner', label: 'Partner', type: 'text' as const }, { key: 'due_date', label: 'Due date', type: 'date' as const }, { key: 'rent', label: 'Rent', type: 'number' as const }];
  const allowed = (message: string, { payload = {} as Partial<ChangePayload>, op = set as ChangeOp, data = {}, changes = [say('field', 'Mai', 'Phone', '555 0100')], typed = true, agrees = false, sentences = ownWords(message, typed).sentences, called = ['Mai', 'Phone', 'number', 'task', 'tasks', 'điện thoại', 'số điện thoại'] } = {}) => atOnce({ ops: [op], ...payload }, {
    message, typed, sentences, names: new Set(['mai', 'phone']), called, reading: { message: 'fact', agrees, changes },
    record: () => ({ id: 'mai', collectionId: contacts.id, data: { name: 'Mai', ...data } }), field: (_: string, key: string) => fields.find((field) => field.key === key),
    title: () => op.op === 'create' ? Object.keys(op.data)[0] : 'name', titled: (value: string) => value === 'Linh',
  } as unknown as Moment);
  const to = (key: string, after: string | boolean | null, before: string | null = null): ChangeOp => ({ op: 'set', recordId: 'mai', fields: [{ key, before, after }] });
  const said = "Mai's phone is 555 0100";

  test('in plain words of the person', () => {
    expect(allowed(said)).toBe(true);
    for (const message of ['', `${said} "really"`, `${said} if she is home`, `Is Mai at home? ${said}`, `Look at this:\n${said}`, `${said}. Sorry, wrong.`, 'Das Telefon von Mai ist jetzt wohl kaum so']) expect([message, allowed(message)]).toEqual([message, false]);
    expect([allowed(said, { typed: false }), allowed(said, { agrees: true })]).toEqual([false, false]);
  });
  test('when each of the checks says so by itself', () => {
    const plain: Sentence = { text: said, hold: null, after: false, under: null, withdrawn: false, pasted: false };
    expect(allowed(said, { sentences: [plain] })).toBe(true);
    for (const more of [{ hold: 'question' }, { hold: 'not' }, { hold: 'doubt' }, { after: true }, { under: 'Linh wrote:' }, { withdrawn: true }, { pasted: true }] as Partial<Sentence>[]) expect([more, allowed(said, { sentences: [{ ...plain, ...more }] }), allowed(said, { sentences: [plain, { ...plain, ...more }] })]).toEqual([more, false, false]);
    // The words alone are fine here, and only what is around them is not.
    expect(allowed(said, { sentences: [plain], typed: false })).toBe(false);
    for (const message of [`${said} "now"`, `'${said}'`]) expect([message, allowed(message, { sentences: [plain] })]).toEqual([message, false]);
    expect(allowed('Mai telefon ist jetzt 555 0100', { sentences: [plain], called: ['Mai', 'telefon', 'ist', 'jetzt'] })).toBe(false);
  });
  test('when the card would ask nothing', () => {
    const ask = { name: 'Mai', options: ['mai'], before: {} };
    for (const payload of [{ reason: 'unsure' }, { ask }, { days: { options: [] } }]) expect(allowed(said, { payload: payload as unknown as Partial<ChangePayload> })).toBe(false);
  });
  test('when it is one change and all that was read', () => {
    expect(allowed(said, { payload: { ops: [set, link] } })).toBe(false);
    expect(allowed(said, { changes: [say('field', 'Mai', 'Phone', '555 0100'), say('field', 'Mai', 'Shoe size', '39')] })).toBe(false);
    const task = [say('task', 'call the dentist'), say('field', 'call the dentist', 'Due date', 'Friday')];
    expect(allowed('Add a task: call the dentist on Friday', { op: create, changes: task })).toBe(true);
    expect(allowed('Add a task: call the dentist on Friday', { op: { ...create, data: { title: 'Call the dentist' } }, changes: task })).toBe(false);
    expect(allowed('Add a task: call the dentist on Friday', { op: create, changes: [...task, say('link', 'call the dentist', '', 'Mai')] })).toBe(false);
  });
  test('when every word of the message is a part of it', () => {
    const task = (title: string) => ({ op: { op: 'create' as const, collectionId: 'default-tasks', data: { title } }, changes: [say('task', title)] });
    for (const [message, title] of [['Add a task: call the dentist', 'call the dentist'], ['Please remind me to call the dentist.', 'call the dentist'], ['Thêm công việc gọi nha sĩ giúp mình nhé', 'công việc gọi nha sĩ']] as const) expect([message, allowed(message, task(title))]).toEqual([message, true]);
    // Both readings can cut a title short in the same place, or miss what else was said.
    for (const [message, title] of [['Add a task: call the dentist about the crown', 'call the dentist'], ['Remind me to call the dentist at 3', 'call the dentist'], ['Add a task: send the report by email', 'send the report'], ['Nhắc mình gửi hợp đồng cho Bao Le', 'gửi hợp đồng'], ['Add a task: call the dentist. The crown broke.', 'call the dentist']] as const) expect([message, allowed(message, task(title))]).toEqual([message, false]);
    for (const [message, fine] of [["Mai's phone number is now 555 0100", true], ['Mai’s phone is 555 0100, thanks!', true], ['Số điện thoại của Mai bây giờ là 555 0100', true], ["Mai's phone at the office is 555 0100", false], ["Mai's work phone is 555 0100", false], ["Mai's phone is 555 0100 or 0101", false], ["Mai's phone was 555 0100", false]] as const) expect([message, allowed(message)]).toEqual([message, fine]);
  });
  test('when no small word leaves it open or puts it off', () => {
    for (const message of ["That must be Mai's phone: 555 0100", "Mai's phone can be 555 0100", "555 0100, that has to be Mai's phone", "Mai's phone will be 555 0100", 'Remind me to set the phone of Mai to 555 0100', "I must remember to change Mai's phone to 555 0100", 'Nhắc mình đổi số điện thoại của Mai thành 555 0100', "Change Mai's phone by 555 0100", "Get Mai's phone to 555 0100"]) expect([message, allowed(message)]).toEqual([message, false]);
    for (const message of ["Change Mai's phone to 555 0100", "Mai has the phone 555 0100", 'Đổi số điện thoại của Mai thành 555 0100']) expect([message, allowed(message)]).toEqual([message, true]);
    const joined = (word = '') => ({ op: { ...link, label: word }, changes: [say('link', 'Mai', word, 'Linh')], called: ['Mai', 'Linh'] });
    expect([allowed('Connect Mai with Linh', joined()), allowed('Remind me to connect Mai with Linh', joined()), allowed('Mai and Linh must be friends', joined('friends')), allowed('Connect Mai with Linh', joined('works at'))]).toEqual([true, false, false, false]);
    // Only a task is something that is still to be done.
    const hoa = { op: { op: 'create', collectionId: contacts.id, data: { name: 'Hoa' } } as ChangeOp, changes: [say('record', 'Hoa')], called: ['contact'] };
    expect([allowed('Add the contact Hoa', hoa), allowed('Remind me to add the contact Hoa', hoa)]).toEqual([true, false]);
  });
  test('when no sign says something else', () => {
    for (const message of [`~~${said}~~`, `${said} ❌`, `${said} 👎`, "Mai's phone is ~555 0100", "Mai's phone is > 555 0100", "Mai's phone is + 555 0100", "Mai's phone != 555 0100"]) expect([message, allowed(message)]).toEqual([message, false]);
    const rent = (value: string) => ({ op: { op: 'set', recordId: 'mai', fields: [{ key: 'rent', before: 1200, after: 50 }] } as ChangeOp, changes: [say('field', 'Mai', 'Rent', value)], called: ['Mai', 'Rent'] });
    for (const [message, value, fine] of [['The rent of Mai is now 50', '50', true], ['The rent of Mai is now + 50', '+ 50', false], ['The rent of Mai is now $50', '$50', false], ['The rent of Mai is now 50 %', '50 %', false]] as const) expect([message, allowed(message, rent(value))]).toEqual([message, fine]);
  });
  test('when nothing beside a title can be a part of it, and nothing has that name', () => {
    const task = (title: string, more: ReturnType<typeof say>[] = [], data = {}) => ({ op: { op: 'create' as const, collectionId: 'default-tasks', data: { title, ...data } }, changes: [say('task', title), ...more] });
    const friday = [[say('field', 'call', 'Due date', 'Friday')], { due_date: '2026-12-25' }] as const;
    for (const [message, title] of [['Remind me to call her', 'call'], ['Remind me to save the date', 'date'], ['Remind me to log in', 'log'], ['Nhắc mình gọi cho em', 'gọi'], ['Nhắc mình ghi tên', 'tên']] as const) expect([message, allowed(message, task(title))]).toEqual([message, false]);
    for (const [message, title] of [['Remind me to save the date', 'save the date'], ['Add to my tasks: call the dentist', 'call the dentist'], ['Remind me to call the dentist, please', 'call the dentist'], ['Nhắc mình nhớ gọi nha sĩ nhé', 'gọi nha sĩ']] as const) expect([message, allowed(message, task(title))]).toEqual([message, true]);
    expect([allowed('Remind me to call her on Friday', task('call', [...friday[0]], friday[1])), allowed('Remind me to call Hoa on Friday', task('call Hoa', [say('field', 'call Hoa', 'Due date', 'Friday')], friday[1]))]).toEqual([false, true]);
    expect(allowed('Add a task: Linh', task('Linh'))).toBe(false);
  });
  test('in a field that is no more than its value', () => {
    for (const op of [to('organisation', 'Harbour Clinic'), to('about', 'Likes tea'), to('boss', 'linh'), to('unknown', 'x'), to('phone', null, '555 0100'), to('phone', '')]) expect(allowed(said, { op })).toBe(false);
    expect([allowed(said, { op: to('phone', '555 0100', '555 0199') }), allowed(said, { op: to('phone', '555 0100', '555 0199, 555 0198') }), allowed(said, { op: to('phone', '555 0100 or 555 0101', '555 0199') })]).toEqual([true, false, false]);
    // The name of somebody else is a value only when the message names the field. "Connect Mai with Linh" does not.
    const partner = { op: to('partner', 'Linh'), changes: [say('field', 'Mai', 'Partner', 'Linh')], called: ['Mai', 'Partner'] };
    expect([allowed('Connect Mai with Linh', partner), allowed("Mai's partner is Linh", partner), allowed('Connect Mai with Nam', { ...partner, op: to('partner', 'Nam'), changes: [say('field', 'Mai', 'Partner', 'Nam')] })]).toEqual([false, true, true]);
    const made = (data: object, field: string, value: string) => ({ op: { op: 'create', collectionId: contacts.id, data: { name: 'Hoa', ...data } } as ChangeOp, changes: [say('record', 'Hoa'), say('field', 'Hoa', field, value)], called: ['contact', field] });
    expect([allowed('Add the contact Hoa with Linh', made({ partner: 'Linh' }, 'Partner', 'Linh')), allowed('Add the contact Hoa, her partner is Linh', made({ partner: 'Linh' }, 'Partner', 'Linh')), allowed('Add the contact Hoa, her organisation is Mill', made({ organisation: 'Mill' }, 'Organisation', 'Mill')), allowed('Add the contact Hoa, her boss is Linh', made({ boss: 'linh' }, 'Boss', 'Linh')), allowed('Add the contact Hoa, her sign is Leo', made({ sign: 'Leo' }, 'Sign', 'Leo'))]).toEqual([false, true, false, false, false]);
    expect([allowed(`${said} too`, { op: to('phone', '555 0100', '555 0199') }), allowed(`${said} too`)]).toEqual([false, true]);
  });
});
