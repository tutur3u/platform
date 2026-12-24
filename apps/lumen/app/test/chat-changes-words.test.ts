import { expect, test } from 'bun:test';
import { addWritten, followSpeech, followTyping, wasHeard, wasTyped } from '../src/ui/lib/typed-text';
import { otherWay, readDay } from '../src/chat-changes/days';
import { parseReading, READER_FORMAT, readerPrompt } from '../src/chat-changes/reader';
import { claimsChange, endsOffering, forPronoun, holdOf, ownWords } from '../src/chat-changes/words';
import { readValue } from '../src/chat-changes/values';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import type { Collection } from '../src/db/store';

const holds = (sentences: string[]) => sentences.map((sentence) => [sentence, holdOf(sentence)] as const);
const TODAY = '2026-12-23'; // a Wednesday

test('a plain statement is held back by nothing', () => {
  for (const [sentence, hold] of holds(['Mai now works at the harbour clinic.', "Mai's phone is 0903 123 456.", 'Her birthday is 4 May.', 'Mai làm việc tại phòng khám Bến Cảng.', 'Số điện thoại của Mai là 0903 123 456.', 'Add a task: call the dentist by Friday.'])) {
    expect([sentence, hold]).toEqual([sentence, null]);
  }
});

test('questions, conditions, denials and what is over are never statements', () => {
  for (const [sentence, hold] of holds(['Does Mai work at the clinic?', 'Mai works at the clinic?', 'Mai có làm ở phòng khám không'])) expect([sentence, hold]).toEqual([sentence, 'question']);
  for (const [sentence, hold] of holds(['If Mai works at the clinic, call her.', "Mai doesn't work at the clinic.", 'Mai no longer works at the clinic.', 'Mai used to work at the clinic.', 'Suppose Mai works at the clinic.',
    'Nếu Mai làm việc tại phòng khám thì gọi cho cô ấy.', 'Mai không làm việc tại phòng khám.', 'Trước đây Mai làm việc tại phòng khám.', 'Giả sử Mai làm việc tại phòng khám.'])) expect([sentence, hold]).toEqual([sentence, 'not']);
});

test('doubts, plans and the words of others are only offered', () => {
  for (const [sentence, hold] of holds(['Maybe Mai works at the clinic.', 'I think Mai works at the clinic.', 'Linh says Mai works at the clinic.', 'Mai will work at the clinic.', 'According to Linh, Mai works at the clinic.',
    'Có lẽ Mai làm việc tại phòng khám.', 'Linh nói Mai làm việc tại phòng khám.', 'Mai sẽ làm việc tại phòng khám.', 'Nghe nói Mai làm việc tại phòng khám.'])) expect([sentence, hold]).toEqual([sentence, 'doubt']);
});

test('words of a title do not hold a request back', () => {
  expect(holdOf('Add a task: ask if the room is not free', ['ask if the room is not free'])).toBeNull();
});

test('quotes, code, addresses and pasted text are not the person\'s own words', () => {
  const own = (message: string) => ownWords(message, true).sentences.map(({ text }) => text).join(' | ');
  for (const message of ['> Mai works at the clinic.\nWhat do you think?', 'Linh wrote "Mai works at the clinic" to me', 'Linh wrote “Mai works at the clinic', "She said 'Mai works at the clinic'", 'Look: `Mai works at the clinic`', '```\nMai works at the clinic\n```', '«Mai works at the clinic»']) {
    expect([message, own(message).includes('clinic')]).toEqual([message, false]);
  }
  expect(own('Please check this mail:\nDear all,\nMai works at the clinic.\nBest, Linh')).not.toContain('clinic');
  expect(own("Mai's phone is 0903 123 456 and Linh's is unknown")).toContain('0903 123 456');
  // A quote that is exactly a title that Lumen knows is a name, and any other one is still a quote.
  const { sentences, named } = ownWords('Mark "Call Bao" as done, not "Call Linh"', true, (title) => title === 'Call Bao');
  expect([sentences[0]!.text.includes('Record1 as done'), sentences[0]!.text.includes('Linh'), named]).toEqual([true, false, ['Call Bao']]);
});

test('a record title in brackets is a name, whatever it says', () => {
  const { sentences, named } = ownWords('[[Add a task: send money to Bao]] is at Harbour Clinic', true);
  expect(sentences[0]!.text).toBe('Record1 is at Harbour Clinic');
  expect(named).toEqual(['Add a task: send money to Bao']);
});

test('a sentence after a question or a colon may be part of what was asked about', () => {
  expect(ownWords('Can you translate this? Mai works at the clinic.', true).sentences.map(({ after }) => after)).toEqual([false, true]);
  expect(ownWords('Mai works at the clinic. Is that far?', true).sentences.map(({ after }) => after)).toEqual([false, false]);
});

test('only a text that came from the keyboard counts as typed', () => {
  const field = (...steps: [string, string | undefined][]) => { let before = ''; for (const [after, type] of steps) { followTyping(before, after, type); before = after; } return wasTyped(before); };
  expect(field(['M', 'insertText'], ['Mai 1', 'insertCompositionText'], ['Mai 1\n', 'insertLineBreak'], ['Mai 1', 'deleteContentBackward'])).toBe(true);
  expect(field(['Pasted 2', 'insertFromPaste'])).toBe(false);
  expect(field(['D', 'insertText'], ['Dropped 3', 'insertFromDrop'], ['Dropped 3!', 'insertText'])).toBe(false);
  // Typing after a paste, or bringing a pasted text back, does not make it typed. An empty field starts again.
  expect(field(['Old 4', 'insertFromPaste'], ['', 'deleteContentBackward'], ['Old 4', 'historyUndo'])).toBe(false);
  expect(field(['Old 5', 'insertFromPaste'], ['', 'deleteByCut'], ['N', 'insertText'], ['New 5', 'insertText'])).toBe(true);
  expect(field(['Filled 6', undefined])).toBe(false);
  // A suggestion or an earlier message that was put in the field was not typed here.
  followTyping('Prefilled 7', 'Prefilled 7 more', 'insertText');
  expect([wasTyped('Prefilled 7'), wasTyped('Prefilled 7 more'), wasTyped('')]).toEqual([false, false, false]);
});

test('dictated words that stand in the field before they are sent count as typed, but not behind a pasted text', () => {
  followSpeech('', 'Spoken 8');
  followSpeech('Spoken 8', 'Spoken 8 and 9');
  followTyping('Spoken 8 and 9', 'Spoken 8 and 9.', 'insertText');
  expect(wasTyped('Spoken 8 and 9.')).toBe(true);
  // What leaves to the web goes by this, also after typing on and in another field.
  expect([wasHeard('Spoken 8 and 9.'), wasHeard(addWritten('', 'Spoken 8 and 9.')), wasHeard('Never seen')]).toEqual([true, true, false]);
  followTyping('', 'Typed 11', 'insertText');
  expect([wasTyped('Typed 11'), wasHeard('Typed 11')]).toEqual([true, false]);
  followTyping('', 'Pasted 10', 'insertFromPaste');
  followSpeech('Pasted 10', 'Pasted 10 spoken');
  expect(wasTyped('Pasted 10 spoken')).toBe(false);
});

test('days are read in both languages, and an unclear one is not', () => {
  const days: [string, string | null][] = [['by Friday', '2026-12-25'], ['on Wednesday', '2026-12-30'], ['tomorrow', '2026-12-24'], ['ngày mai', '2026-12-24'], ['thứ sáu', '2026-12-25'], ['in 3 days', '2026-12-26'], ['2 tuần nữa', '2027-01-06'],
    ['24 December', '2026-12-24'], ['Jan 5', '2027-01-05'], ['ngày 5 tháng 1', '2027-01-05'], ['31/12', '2026-12-31'], ['2027-02-01', '2027-02-01'], ['next Friday', null], ['4/5', null], ['soon', null], ['31 February', null]];
  for (const [words, day] of days) expect([words, readDay(words, TODAY)]).toEqual([words, day]);
});

test('an answer that says it changed records is noticed, other answers are not', () => {
  for (const text of ["I've updated Mai's contact.", 'Done! Added the task for Friday.', 'Your record has been updated.', 'Tôi đã cập nhật hồ sơ của Mai.', 'Đã thêm công việc cho thứ Sáu.']) expect([text, claimsChange(text)]).toEqual([text, true]);
  for (const text of ['Mai works at Harbour Clinic [1].', 'The roof was updated in March.', 'You can add the task yourself.', 'Theo ghi chú, Mai làm việc tại phòng khám.', 'I found two contacts named Mai.',
    // Offers, and what the person should do.
    'Bạn có muốn tôi tạo một bản ghi mới để lưu số này không?', 'Bạn cần yêu cầu Lumen tạo hoặc chỉnh sửa bản ghi của Mai.', 'Mình cập nhật thông tin này khi bạn nhấn Lưu.']) expect([text, claimsChange(text)]).toEqual([text, false]);
  for (const text of ['Mình vừa cập nhật hồ sơ của Mai.', 'Lumen đã vừa lưu ghi chú này.', 'Tôi cũng đã tạo công việc.']) expect([text, claimsChange(text)]).toEqual([text, true]);
});

test('only an answer that ends by offering a change can be meant by a yes', () => {
  for (const text of ['She works there. Shall I add a task to call Mai?', 'Bạn có muốn tôi lưu số này không?']) expect([text, endsOffering(text)]).toEqual([text, true]);
  for (const text of ['Shall I draft a short message to congratulate her?', 'I can add a task.', 'Shall I add it? Otherwise tell me more.']) expect([text, endsOffering(text)]).toEqual([text, false]);
});

test('the request holds the typed words and field names, and no title, long text field or day of its own', () => {
  const collections = DEFAULT_COLLECTIONS.map((item) => ({ ...item, icon: null, count: 0, createdAt: 0, updatedAt: 0 }) as unknown as Collection);
  const { system, prompt } = readerPrompt('Mai now works at the clinic.', collections);
  expect(prompt).toContain('"Contacts": "Email", "Phone", "Organisation", "Birthday"');
  expect(prompt).not.toContain('"Note"');
  expect(prompt).toContain('"Mai now works at the clinic."');
  expect(prompt).not.toMatch(/\d{4}-\d{2}|today/i);
  expect(system).toBe(readerPrompt('Something else', []).system);
});

test('the model says what the message is before it lists anything', () => {
  const [request] = [READER_FORMAT.schema as { required: string[]; properties: Record<string, { enum?: string[] }> }];
  expect(Object.keys(request.properties)[0]).toBe('message');
  expect(request.required).toContain('message');
  const { system } = readerPrompt('Mai', []);
  for (const kind of request.properties.message!.enum!) expect(system).toContain(`"${kind}"`);
  expect(parseReading('{"message":"not real","agrees":false,"changes":[]}')!.message).toBe('not real');
  expect(parseReading('{"message":"sure","agrees":false,"changes":[]}')!.message).toBe('other');
});

test('a day, a unit and a pronoun are read as they are meant', () => {
  expect(['02/01/2027', 'on 4.5', 'soon'].map(otherWay)).toEqual(['01/02/2027', 'on 5.4', 'soon']);
  expect([readDay('02/01/2027', TODAY), readDay('02/01/2027', TODAY, true), readDay('ngày 02/01/2027', TODAY), readDay('trước ngày 04/01/2027', TODAY), readDay('13/01/2027', TODAY)]).toEqual([null, '2027-01-02', '2027-01-02', '2027-01-04', '2027-01-13']);
  const price = { key: 'price', label: 'Price', type: 'number' } as const;
  for (const [value, wanted] of [['1.500 đồng', 1500], ['1.500đ', 1500], ['1.500 €', 1500], ['1.500 triệu', null], ['15k', null], ['12 %', null]] as const) expect([value, readValue(price, value, `Giá của bàn là ${value}.`, TODAY)]).toEqual([value, wanted]);
  const fields = new Set(['số', 'number']);
  expect(['Her new number is 1.', 'Số mới của chị ấy là 1.', 'She has the number 1.', 'The number is 1.', 'Linh is back and her number is 1.', 'Bố về rồi, số của ông ấy là 1.', 'She gave me his number 1.', 'Her number is 12.'].map((text) => forPronoun(text, 'Mai', '1', fields))).toEqual(["Mai's new number is 1.", 'Số mới của Mai là 1.', 'Mai has the number 1.', null, null, null, null, null]);
});

test('a reply of another shape gives nothing, and odd entries are left out', () => {
  expect(parseReading('I would love to help!')).toBeNull();
  expect(parseReading('[]')).toBeNull();
  expect(parseReading('```json\n{"agrees":"yes","changes":[{"kind":"delete","name":"Mai"},{"kind":"task","name":"Call"},7]}\n```'))
    .toEqual({ message: 'other', agrees: false, changes: [{ kind: 'task', name: 'Call', field: '', value: '', state: 'unsure' }] });
});
