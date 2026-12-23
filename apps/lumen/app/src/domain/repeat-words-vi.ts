import { WORKDAYS } from './repeat';
import { dated, type Draft, type Language, lastOf, starts, type Unit, words } from './repeat-grammar';

const NUMBERS: Record<string, number> = { một: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9, mười: 10 };
const COUNT = '\\d{1,3}|một|hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín|mười';
const UNIT = '(phút|giờ|tiếng|ngày|tuần|tháng|quý|năm)';
const EVERY = '(?:cứ mỗi|mỗi|cứ|hằng|hàng)';
/** "Hằng" and "hàng" are spelled both ways. */
const ALWAYS = '(?:hằng|hàng|mỗi|của mỗi|trong mỗi)';
const DAY = '(?:thứ (?:hai|ba|tư|năm|sáu|bảy|bẩy|[2-7])|t[2-7]|chủ nhật|cn)';
const DAYS = `${DAY}(?:(?: ?, ?(?:và )?| và | & |/| - )${DAY})*`;
const DATE = '(?:ngày )?(\\d{1,2})(?:/| tháng )(\\d{1,2})';
const LIST = '\\d{1,2}(?:(?: ?, ?(?:và )?| và | & )(?:ngày )?\\d{1,2})*';
const CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const UNITS: Record<string, Unit> = { phút: 'minute', giờ: 'hour', tiếng: 'hour', ngày: 'day', tuần: 'week', tháng: 'month', quý: 'quarter', năm: 'year' };

const count = (text: string) => NUMBERS[text] ?? Number(text);
const numbers = (text: string) => [...text.matchAll(/\d+/g)].map(([n]) => Number(n));
const real = (all: number[]) => all.length > 0 && all.every((n) => n >= 1 && n <= 31);
const weekdays = (text: string) => [...new Set([...text.matchAll(new RegExp(DAY.replaceAll(' ', '\\s+'), 'gu'))].map(([day]) => (
  day.startsWith('c') ? 'SU' : CODES[count(day.replace(/^t(?:hứ\s+)?/u, '')) - 2]!)))];
function placed(last: boolean, period: string, day?: string): Draft {
  const at = last ? -1 : 1;
  if (period === 'năm') return { unit: 'year', months: [last ? 12 : 1], monthDays: [at] };
  return { unit: 'month', ...(period === 'quý' && { months: last ? [3, 6, 9, 12] : [1, 4, 7, 10] }), ...(day ? { days: [`${at}${weekdays(day)[0]}`] } : { monthDays: [at] }) };
}
const often = (times: number, unit: Unit): Draft => (times === 1 || unit === 'day' ? { unit }
  : { unit, ask: 'days', options: [{ times, freq: unit === 'week' ? 'WEEKLY' : unit === 'year' ? 'YEARLY' : 'MONTHLY' }] });

type Build = (match: RegExpExecArray, today: string) => Draft | null;
const BASES: [RegExp, Build][] = [
  [words(`(?:ngày )?(?:mùng|mồng) (\\d{1,2}|${COUNT})(?: ${ALWAYS} tháng)?`), (m) => (real([count(m[1]!)]) ? { unit: 'month', monthDays: [count(m[1]!)], ask: 'solar' } : null)],
  [words(`${DATE} ${ALWAYS} năm`), (m, today) => (dated(today, Number(m[1]), Number(m[2])) ? { unit: 'year', monthDays: [Number(m[1])], months: [Number(m[2])] } : null)],
  [words(`(?:các )?ngày (${LIST}) ${ALWAYS} tháng`), (m) => (real(numbers(m[1]!)) ? { unit: 'month', monthDays: numbers(m[1]!) } : null)],
  [words(`(?:vào )?ngày (cuối|đầu)(?: cùng| tiên)?(?: của)?(?: ${EVERY})? (tháng|quý|năm)`), (m) => placed(m[1] === 'cuối', m[2]!)],
  [words(`(cuối|đầu) ${ALWAYS} (tháng|quý|năm)|${ALWAYS} (cuối|đầu) (tháng|quý|năm)`), (m) => placed((m[1] ?? m[3]) === 'cuối', (m[2] ?? m[4])!)],
  [words(`(${DAY}) (cuối|đầu)(?: cùng| tiên)?(?: của)?(?: ${EVERY})? tháng`), (m) => placed(m[2] === 'cuối', 'tháng', m[1])],
  [words(`(?:các |vào )?(${DAYS}) (?:cách tuần|${EVERY} (?:hai|2) tuần)`), (m) => ({ unit: 'week', n: 2, days: weekdays(m[1]!) })],
  [words(`(?:các |vào )?(${DAYS}) ${ALWAYS} tuần`), (m) => ({ unit: 'week', days: weekdays(m[1]!) })],
  [words(`${EVERY} (${DAYS})`), (m) => ({ unit: 'week', days: weekdays(m[1]!) })],
  [words(`(?:${EVERY}|các|mọi|vào) ngày (?:làm việc|trong tuần)`), () => ({ unit: 'week', days: WORKDAYS.split(',') })],
  [words(`${EVERY} cuối tuần`), () => ({ unit: 'week', days: ['SA', 'SU'] })],
  [words(`(${COUNT}) lần (?:một |mỗi |trong một |/ ?)${UNIT}`), (m) => (UNITS[m[2]!] === 'hour' || UNITS[m[2]!] === 'minute' ? null : often(count(m[1]!), UNITS[m[2]!]!))],
  [new RegExp(`(?<![\\p{L}\\p{N}])(${COUNT})\\s+lần/(ngày|tuần|tháng|quý|năm)(?![\\p{L}\\p{N}])`, 'u'), (m) => often(count(m[1]!), UNITS[m[2]!]!)],
  [words(`${EVERY} ${UNIT} (${COUNT}) lần`), (m) => often(count(m[2]!), UNITS[m[1]!]!)],
  [words(`${EVERY} (${COUNT}) ${UNIT}(?: (?:một|1) lần|/lần)?`), (m) => ({ unit: UNITS[m[2]!]!, n: count(m[1]!) })],
  [words(`(${COUNT}) ${UNIT}(?: (?:một|1) lần|/lần)`), (m) => ({ unit: UNITS[m[2]!]!, n: count(m[1]!) })],
  [words('cách (ngày|tuần|tháng|năm)'), (m) => ({ unit: UNITS[m[1]!]!, n: 2 })],
  // "Đặt hàng tháng 5" is an order in May.
  [words(`(?:(?:hằng|mỗi|cứ mỗi) ${UNIT}|hàng ${UNIT}(?!\\s+\\d))(?: (?:một|1) lần)?`), (m) => ({ unit: UNITS[(m[1] ?? m[2])!]! })],
];

function endDate(text: string, today: string): { day: string; length: number } | null {
  const year = Number(today.slice(0, 4));
  const forms: [string, (m: RegExpExecArray) => string | null][] = [
    ['(\\d{4})-(\\d{2})-(\\d{2})', (m) => dated(today, Number(m[3]), Number(m[2]), Number(m[1]))],
    [`${DATE}(?:(?:/| năm |, ?)(\\d{4}))?`, (m) => dated(today, Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined)],
    ['(?:hết |cuối )?tháng (\\d{1,2})(?:(?:/| năm )(\\d{4}))?', (m) => {
      const month = Number(m[1]);
      return month < 1 || month > 12 ? null : lastOf(m[2] ? Number(m[2]) : month >= Number(today.slice(5, 7)) ? year : year + 1, month);
    }],
    ['(?:hết|cuối) năm(?: nay| (\\d{4}))?', (m) => `${m[1] ?? year}-12-31`],
    ['(?:hết|cuối) tháng(?: này)?', () => lastOf(year, Number(today.slice(5, 7)))],
  ];
  for (const [form, build] of forms) {
    const match = starts(form).exec(text);
    if (match) { const day = build(match); return day ? { day, length: match[0].length } : null; }
  }
  return null;
}

function tail(rest: string, draft: Draft, today: string) {
  const at = (source: string) => starts(`,? ?${source}`).exec(rest);
  let m = at('(?:vào )?(?:lúc )?\\d{1,2}(?:h\\d{0,2}|:\\d{2}| giờ(?: \\d{1,2}(?: phút)?| rưỡi)?)(?: (?:sáng|trưa|chiều|tối))?') ?? at('(?:vào )?(?:buổi )?(?:sáng|trưa|chiều|tối)');
  if (m) return m[0].length;
  if ((m = at(`(?:trong |, ?)?(${COUNT}) lần`)) && draft.count === undefined && !draft.ask) { draft.count = count(m[1]!); return m[0].length; }
  if ((m = at(`trong (?:vòng )?(${COUNT}) ${UNIT}(?: tới)?`))) { draft.length = { n: count(m[1]!), unit: UNITS[m[2]!]! }; return m[0].length; }
  if ((m = at('(?:cho đến|cho tới|đến|tới)(?: khi)?'))) {
    const end = endDate(rest.slice(m[0].length), today);
    if (end) draft.until = end.day;
    else draft.ask ??= 'limit';
    return m[0].length + (end?.length ?? 0);
  }
  if ((m = at(`(?:bắt đầu )?từ (?:ngày )?${DATE}(?:/(\\d{4}))?`))) {
    const start = dated(today, Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined);
    if (start) draft.start = start;
    return start ? m[0].length : 0;
  }
  if ((m = at('(?:theo )?(?:dương lịch|lịch dương)'))) { if (draft.ask === 'solar') delete draft.ask; return m[0].length; }
  if (draft.ask || draft.days || draft.monthDays) return 0;
  if ((m = at(`(?:vào )?${DATE}`)) && draft.unit === 'year') { Object.assign(draft, { monthDays: [Number(m[1])], months: [Number(m[2])] }); return m[0].length; }
  if ((m = at('(?:vào )?(?:ngày )?(?:mùng|mồng) (\\d{1,2})')) && draft.unit === 'month') { Object.assign(draft, { monthDays: [Number(m[1])], ask: 'solar' }); return m[0].length; }
  if ((m = at(`(?:vào )?(?:các )?ngày (${LIST})`)) && (draft.unit === 'month' || draft.unit === 'quarter') && real(numbers(m[1]!))) { draft.monthDays = numbers(m[1]!); return m[0].length; }
  if ((m = at('(?:vào )?ngày (cuối|đầu)(?: cùng| tiên)?(?: tháng| quý)?')) && (draft.unit === 'month' || (draft.unit === 'quarter' && (draft.n ?? 1) === 1))) {
    Object.assign(draft, placed(m[1] === 'cuối', draft.unit === 'month' ? 'tháng' : 'quý'));
    return m[0].length;
  }
  if ((m = at('(?:vào )?ngày làm việc (cuối cùng|đầu tiên)')) && draft.unit === 'month') { Object.assign(draft, { days: WORKDAYS.split(','), positions: [m[1] === 'cuối cùng' ? -1 : 1] }); return m[0].length; }
  if ((m = at(`(?:vào )?(${DAY}) (đầu tiên|cuối cùng|lần thứ ([2-5]))`)) && draft.unit === 'month') { draft.days = [`${m[3] ?? (m[2] === 'cuối cùng' ? -1 : 1)}${weekdays(m[1]!)[0]}`]; return m[0].length; }
  if ((m = at(`(?:vào )?(${DAYS})`)) && draft.unit === 'week') { draft.days = weekdays(m[1]!); return m[0].length; }
  return 0;
}

const NEVER = words([
  'từng', 'đã', 'trước đây', 'trước kia', 'hồi (?:đó|trước|xưa|nhỏ)', 'ngày xưa', 'không còn', 'không', 'chưa', 'chẳng', 'đừng', 'ngừng', 'ngưng', 'dừng', 'thôi', 'hủy', 'huỷ', 'bỏ',
  'nếu', 'có lẽ', 'có thể', 'hay là', 'thay vì', 'giá mà', 'năm ngoái', 'tháng trước', 'tuần trước', `(?:trong|sau) (?:${COUNT}) ${UNIT} (?:qua|trước)`,
].join('|'));
const NOT_FORGET = words('(?:đừng|không|chớ)(?: được)? quên', 'g');
const NAMES = /(?<!\p{L})(?:báo\s+cáo|tiền|lương|doanh\s+thu|doanh\s+số|chi\s+phí|chi\s+tiêu|hóa\s+đơn|hoá\s+đơn|ngân\s+sách|kế\s+hoạch|bản\s+tin|tạp\s+chí|lịch|thói\s+quen|công\s+việc|sinh\s+hoạt|cuộc\s+sống|số\s+liệu|mục\s+tiêu|nhu\s+cầu|giá|đời\s+sống)\s*$/u;
const DOING = words('nộp|gửi|làm|viết|trả|đóng|thanh toán|kiểm tra|chuẩn bị|đọc|in|xem|cập nhật|chuyển|thu|tính|tổng hợp|lập|ghi|nhắc|soạn|duyệt|phải|cần|nhớ');

export const vietnamese: Language = {
  base(text, _loose, today) {
    for (const [pattern, build] of BASES) {
      const match = pattern.exec(text);
      const draft = match && build(match, today);
      if (match && draft) return { at: match.index, end: match.index + match[0].length, draft };
    }
    return null;
  },
  tail,
  never: (text) => /\?\s*$/.test(text) || NEVER.test(text.replace(NOT_FORGET, ' ')),
  // "Báo cáo hằng quý" names a report. "Nộp báo cáo hằng quý" is something to do every quarter.
  named: (before) => NAMES.test(before) && !DOING.test(before),
  lunar: (text, repeating) => words('rằm|ngày giỗ|đám giỗ|giỗ|tháng giêng|tháng chạp|cúng mùng').exec(text)
    ?? (repeating ? words('âm lịch|lịch âm|âm|al').exec(text) : null),
};
