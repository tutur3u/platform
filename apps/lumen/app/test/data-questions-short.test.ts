import { expect, test } from 'bun:test';
import { dueIn, periodsIn } from '../src/facts/when';
import type { Finding } from '../src/questions/types';
import { plainQuestion } from '../src/questions/words';

const found = (kind: Finding['kind'], more: Partial<Finding>): Finding => ({ kind, score: 5, records: [], who: [], values: {}, days: [], quotes: [], near: [], sure: true, ...more });
const FOUR = ['Mara Quill', 'Ivo Brandt', 'Lena Osei', 'Tam Ruiz'];
const file = 'Register of the autumn season';
const EACH: [Finding, string, string][] = [
  [found('rhythm', { who: FOUR, values: { weekdays: '2,4' } }), 'Why is it often Mara Quill and 3 others on Tue and Thu?', 'Vì sao Mara Quill và 3 tên khác hay xuất hiện vào T3 và T5?'],
  [found('rhythm', { who: ['Tam Ruiz'], values: { weekdays: '0' } }), 'Why is it often Tam Ruiz on Sundays?', 'Vì sao Tam Ruiz hay xuất hiện vào chủ Nhật?'],
  [found('rhythm', { who: FOUR, what: 'Mark', values: { weekdays: '2,4', state: 'late' } }), 'Why is it often “late” on Tuesdays and Thursdays?', 'Vì sao Mara Quill và 3 tên khác hay có “late” vào T3 và T5?'],
  [found('rhythm', { who: FOUR, what: 'Distance', values: { weekdays: '2,4', high: 'number' } }), 'Why is Distance so often high on Tuesdays and Thursdays?', 'Vì sao Distance thường cao vào thứ Ba và thứ Năm?'],
  [found('rhythm', { who: FOUR, values: { weekdays: '2,4', common: 'North ferry' } }), 'What links Mara Quill and 3 others with North ferry?', 'Mara Quill và 3 tên khác liên quan gì đến North ferry?'],
  [found('rhythm', { who: ['Tam Ruiz'], values: { weekdays: '2', common: 'Tram 6' } }), 'What links Tam Ruiz with Tram 6 on Tuesdays?', 'Tam Ruiz liên quan gì đến Tram 6 vào thứ Ba?'],
  [found('change', { what: 'Power', values: { before: 41, after: 71.9, file: 'Pump PX-310' }, days: ['2026-10-09'] }), 'Why did Power in “Pump PX-310” go from about 41 to 71.9?', 'Vì sao Power trong “Pump PX-310” đổi từ khoảng 41 sang 71,9?'],
  [found('outlier', { who: ['RC-0106'], what: 'Amount', values: { value: '9400', usual: 212, file } }), 'Why is Amount 9400 for RC-0106 and not around 212?', 'Vì sao Amount của RC-0106 là 9400 mà không phải khoảng 212?'],
  [found('gap', { who: ['RC-0110'], values: { code: 'RC-0110', before: 'RC-0109', after: 'RC-0111' } }), 'Why is RC-0110 missing between RC-0109 and RC-0111?', 'Vì sao thiếu RC-0110 giữa RC-0109 và RC-0111?'],
  [found('twice', { who: ['RC-0110'], values: { times: 2, one: file, two: 'Bills' } }), 'Why is RC-0110 in more than one place?', 'Vì sao RC-0110 có ở nhiều nơi?'],
  [found('missing', { who: ['Tam Ruiz'], values: { one: file, two: 'Members' } }), 'Why is Tam Ruiz not in “Members”?', 'Vì sao Tam Ruiz không có trong “Members”?'],
  [found('conflict', { who: ['Tam Ruiz'], what: 'Boat', values: { one: 'Heron', two: 'Otter', oneFile: file, twoFile: 'Members' } }), 'Which Boat is right for Tam Ruiz: Heron or Otter?', 'Boat nào đúng cho Tam Ruiz: Heron hay Otter?'],
  [found('empty', { who: FOUR.slice(0, 3), what: 'Paid on', values: { file } }), 'Why is Paid on still empty for Mara Quill and 2 others?', 'Vì sao Paid on của Mara Quill và 2 tên khác vẫn còn trống?'],
  [found('unanswered', { who: ['Lena'], values: { file: 'Board' } }), 'Did Lena ever get an answer in “Board”?', 'Đã có ai trả lời Lena trong “Board” chưa?'],
  [found('due', { days: ['2026-12-30'] }), 'Which tasks are due by December 30?', 'Việc nào có hạn đến ngày 30 tháng 12?'],
  [found('open', { what: 'Boat repairs' }), 'What is still open in “Boat repairs”?', 'Trong “Boat repairs”, mục nào vẫn chưa xong?'],
];

test('a question is short enough to be read at a glance, and leaves out what does not fit', () => {
  for (const [finding, en, vi] of EACH) {
    expect([plainQuestion(finding, 'en'), plainQuestion(finding, 'vi')?.normalize('NFC')]).toEqual([en, vi.normalize('NFC')]);
    for (const text of [en, vi]) expect([text, text.length <= 60]).toEqual([text, true]);
  }
});

test('one that stays long without its extras is not asked', () => {
  const missing = (two: string) => plainQuestion(found('missing', { who: ['Tam Ruiz'], values: { one: 'Members', two } }), 'en');
  expect(missing('Everybody who rowed in the autumn season of 2026')).toBe('Why is Tam Ruiz not in “Everybody who rowed in the autumn season of 2026”?');
  expect(missing('Everybody who rowed in the autumn season of 2026, with boats and times')).toBeNull();
});

test('the question about the next days is understood as one about what is due by then', () => {
  const now = new Date(2026, 11, 24, 10).getTime();
  for (const locale of ['en', 'vi'] as const) {
    const text = plainQuestion(found('due', { days: ['2026-12-30'] }), locale)!;
    expect(dueIn(text, periodsIn(text, now))).toMatchObject({ from: null, until: '2026-12-30' });
  }
});
