import { expect, test } from 'bun:test';
import { readRepeat, repeatsIn } from '../src/domain/repeat-words';

const TODAY = '2026-12-22';
const said = (text: string) => repeatsIn(text, TODAY).map(({ rule, ask }) => [ask, rule].filter(Boolean).join(' ')).join(' | ');

const CLEAR: [string, string][] = [
  ['Water the plants every day', 'FREQ=DAILY'],
  ['Team sync every 2 weeks on Tuesday', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU'],
  ['Clean the filter every other Friday at 5pm', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR'],
  ['Stand-up on weekdays at 9:15', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'],
  ['Board meeting: first Monday of the month', 'FREQ=MONTHLY;BYDAY=1MO'],
  ['Close the books on the last day of the quarter', 'FREQ=MONTHLY;BYMONTH=3,6,9,12;BYMONTHDAY=-1'],
  ['Pay the cleaner on the last working day of each month', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'],
  ['Stretch every 90 minutes', 'FREQ=MINUTELY;INTERVAL=90'],
  ['Take the pill every 8 hours for 10 times', 'FREQ=HOURLY;INTERVAL=8;COUNT=10'],
  ['Pay rent on the 1st of every month', 'FREQ=MONTHLY;BYMONTHDAY=1'],
  ['Pay wages on the 1st and 15th of each month', 'FREQ=MONTHLY;BYMONTHDAY=1,15'],
  ['Course every Monday and Wednesday until March', 'FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270331'],
  ['Physio every Tuesday, 10 times', 'FREQ=WEEKLY;BYDAY=TU;COUNT=10'],
  ['Physio every Tuesday for 6 weeks', 'FREQ=WEEKLY;BYDAY=TU;COUNT=6'],
  ['Renew the permit every year on 4 May', 'FREQ=YEARLY;BYMONTH=5;BYMONTHDAY=4'],
  ['Send flowers every May 4th', 'FREQ=YEARLY;BYMONTH=5;BYMONTHDAY=4'],
  ['Do not forget to call Ama every Sunday.', 'FREQ=WEEKLY;BYDAY=SU'],
  ['Swim every day until 31 January 2027', 'FREQ=DAILY;UNTIL=20270131'],
  ['Backup monthly on the 31st', 'FREQ=MONTHLY;BYMONTHDAY=31'],
  ['Đi bộ hằng ngày', 'FREQ=DAILY'],
  ['Họp nhóm thứ Hai hằng tuần', 'FREQ=WEEKLY;BYDAY=MO'],
  ['Học bơi thứ 3 và thứ 5 hàng tuần', 'FREQ=WEEKLY;BYDAY=TU,TH'],
  ['Tưới cây cách ngày', 'FREQ=DAILY;INTERVAL=2'],
  ['Dọn kho mỗi 2 tuần vào thứ Sáu', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR'],
  ['Trả tiền nhà ngày 5 hằng tháng', 'FREQ=MONTHLY;BYMONTHDAY=5'],
  ['Chốt sổ ngày cuối quý', 'FREQ=MONTHLY;BYMONTH=3,6,9,12;BYMONTHDAY=-1'],
  ['Chốt công cuối mỗi tháng', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
  ['Gọi cho mẹ mỗi Chủ nhật đến hết tháng 3', 'FREQ=WEEKLY;BYDAY=SU;UNTIL=20270331'],
  ['Đóng bảo hiểm 4/5 hằng năm', 'FREQ=YEARLY;BYMONTH=5;BYMONTHDAY=4'],
  ['Uống thuốc 8 tiếng một lần', 'FREQ=HOURLY;INTERVAL=8'],
  ['Họp dự án thứ Hai đầu tiên hằng tháng', 'FREQ=MONTHLY;BYDAY=1MO'],
  ['Đừng quên gửi báo cáo thứ Sáu hằng tuần', 'FREQ=WEEKLY;BYDAY=FR'],
  ['Đóng quỹ mùng 1 hằng tháng dương lịch', 'FREQ=MONTHLY;BYMONTHDAY=1'],
];
test('clear wording in English and Vietnamese gives one rule', () => {
  for (const [text, rule] of CLEAR) expect([text, said(text)]).toEqual([text, rule]);
});

const ASKED: [string, string][] = [
  ['Newsletter goes out biweekly', 'meaning'],
  ['Call the bank bimonthly', 'meaning'],
  ['Check the pump every second Friday', 'meaning'],
  ['Run twice a week', 'days'],
  ['Pay the insurance monthly', 'day FREQ=MONTHLY'],
  ['Water the ferns weekly', 'day FREQ=WEEKLY'],
  ['Test the alarm every 3 months', 'day FREQ=MONTHLY;INTERVAL=3'],
  ['Swim every Monday until the pool closes', 'limit FREQ=WEEKLY;BYDAY=MO'],
  ['Chạy bộ 2 lần một tuần', 'days'],
  ['Nộp báo cáo hằng quý', 'day FREQ=MONTHLY;INTERVAL=3'],
  ['Kiểm tra máy bơm hàng tháng', 'day FREQ=MONTHLY'],
  ['Thắp hương mùng 1 hằng tháng', 'solar FREQ=MONTHLY;BYMONTHDAY=1'],
  // The lunar calendar gets a plain answer and never a rule.
  ['Giỗ ông nội 12/3 hằng năm', 'lunar'],
  ['Cúng rằm hằng tháng', 'lunar'],
  ['Họp họ mùng 10 tháng 3 âm lịch hằng năm', 'lunar'],
  ['Family dinner every month by the lunar calendar', 'lunar'],
];
test('unclear wording is a question, and the lunar calendar never becomes a solar rule', () => {
  for (const [text, answer] of ASKED) expect([text, said(text)]).toEqual([text, answer]);
  expect(repeatsIn('Newsletter goes out biweekly', TODAY)[0]!.options).toEqual([{ rule: 'FREQ=WEEKLY;INTERVAL=2' }, { times: 2, freq: 'WEEKLY' }]);
  for (const [text, answer] of ASKED) if (answer === 'lunar') expect(repeatsIn(text, TODAY)[0]).toEqual({ phrase: text, line: text, ask: 'lunar' });
});

const NEVER = [
  'Quarterly report', 'Daily standup notes', 'The monthly invoice is late', 'Send the weekly newsletter', 'Monthly, quarterly and yearly figures', 'Our weekly is cancelled', 'Annual review with Kofi',
  'We used to meet weekly', 'We no longer meet every Monday', 'They stopped the call every Friday', 'I went swimming every day last year', 'We met every Tuesday', 'She called every day', 'It was every Friday back then',
  'Should we meet every week?', 'If it rains every day we move inside', 'Maybe run every morning and every day', 'The bus does not run every hour', 'I would call every Sunday',
  'Tickets cost $50 a month', 'He works 38 hours per week', 'Every day of the trip', 'Every minute counts', 'Finish within 2 weeks', 'Back in 3 days', 'Every time we meet', 'Everyday carry', 'The best May in years', 'Lunch on Monday', 'Until March', 'Three weeks in May',
  'Báo cáo hằng quý', 'Chi phí hàng tháng', 'Lịch hằng tuần', 'Trước đây họp hằng tuần', 'Chúng tôi từng gặp nhau mỗi thứ Hai', 'Không còn họp hằng tuần', 'Đã họp mỗi tuần năm ngoái', 'Có nên họp hằng tuần không?', 'Nếu mưa mỗi ngày thì nghỉ',
  'Giá 50 nghìn một tháng', 'Họp thứ Hai', 'Cuối tháng gửi hồ sơ', 'Mỗi người một việc', 'Đặt hàng tháng 5', 'Hoàn thành trong 2 tuần', 'Khai trương 15/8 âm lịch',
];
test('names, the past, doubts, amounts and single dates are never offered', () => {
  expect(NEVER.map((text) => [text, said(text)]).filter(([, answer]) => answer)).toEqual([]);
});

test('the words it came from are kept as written, one per sentence, and once', () => {
  const note = 'Kofi owns the pump.\nCheck it Every 2 Weeks on Monday, please. We used to do it weekly.\nCheck it every 2 weeks on Monday.\nGọi Lan mỗi thứ Tư.';
  expect(repeatsIn(note, TODAY).map(({ phrase, rule }) => [phrase, rule])).toEqual([['Every 2 Weeks on Monday', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO'], ['mỗi thứ Tư', 'FREQ=WEEKLY;BYDAY=WE']]);
});

test('a typed repeat is read whole or not at all', () => {
  const rule = (text: string) => { const found = readRepeat(text, TODAY); return found && [found.ask, found.rule].filter(Boolean).join(' '); };
  for (const [text, value] of [
    ['weekly', 'day FREQ=WEEKLY'], ['2 weeks', 'day FREQ=WEEKLY;INTERVAL=2'], ['Friday', 'FREQ=WEEKLY;BYDAY=FR'], ['Repeats every 2 weeks on Tue', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU'], ['rrule:freq=weekly;byday=mo', 'FREQ=WEEKLY;BYDAY=MO'],
    ['hằng ngày', 'FREQ=DAILY'], ['lặp lại mỗi 2 tuần', 'day FREQ=WEEKLY;INTERVAL=2'], ['thứ hai hằng tuần', 'FREQ=WEEKLY;BYDAY=MO'], ['biweekly', 'meaning'], ['rằm hằng tháng', 'lunar'],
    ['every Monday starting 4 January', 'DTSTART;VALUE=DATE:20270104\nRRULE:FREQ=WEEKLY;BYDAY=MO'],
  ] as const) expect([text, rule(text)]).toEqual([text, value]);
  for (const text of ['', 'soon', 'every week with Kofi', 'Quarterly report', '12', 'every 0 days', 'hàng tháng 5', 'every 32nd of the month', 'RSCALE=CHINESE;FREQ=YEARLY']) expect([text, rule(text)]).toEqual([text, null]);
});
