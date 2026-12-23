import type { openApp } from '../../src/app';
import type { StoredRecord } from '../../src/db/store';
import type { Field, RecordData } from '../../src/domain/fields';
import { holds, refuses } from './judge';
import type { Value } from './questions';
import type { Lang } from './sets';

/** 24 invented questions, most of them about time, for a fixed Wednesday. Everything was imported on one day. */
export const TODAY = '2026-12-23';
export const IMPORTED = '2026-12-20';
export const at = (day: string) => new Date(`${day}T12:00:00`).getTime();

/** busy: old weekly notes beside current work. old: nothing newer than January. */
export type WorldName = 'busy' | 'old';
export type NowKind = 'focus' | 'overdue' | 'tomorrow' | 'weekly' | 'month' | 'active' | 'decision' | 'old' | 'plain';
export interface NowCase {
  id: string; lang: Lang; world: WorldName; kind: NowKind; ask: string;
  /** Text that has to reach the model for the question to be answerable. */
  needs: string[];
  /** Every group must be in the answer; the values in a group are alternatives. */
  accept: Value[][];
  /** Signs of an answer from a record that is out of date. */
  reject: Value[];
}
type App = ReturnType<typeof openApp>;
interface Row { dataset: string; data: RecordData }

const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const long = (key: string, label: string): Field => ({ key, label, type: 'longtext' });
const date = (key: string, label: string): Field => ({ key, label, type: 'date' });
const choice = (key: string, label: string, ...options: string[]): Field => ({ key, label, type: 'choice', options });
const DATASETS: Record<Lang, { id: string; name: string; fields: Field[] }[]> = {
  en: [
    { id: 'projects', name: 'Projects', fields: [text('name', 'Name'), choice('status', 'Status', 'planned', 'active', 'done'), date('start_date', 'Start date'), date('end_date', 'End date'), long('goal', 'Goal')] },
    { id: 'decisions', name: 'Decisions', fields: [text('title', 'Title'), date('date', 'Date'), long('reason', 'Reason')] },
  ],
  vi: [
    { id: 'projects', name: 'Dự án', fields: [text('name', 'Tên'), choice('trang_thai', 'Trạng thái', 'dự kiến', 'đang làm', 'đã xong'), date('start_date', 'Ngày bắt đầu'), date('end_date', 'Ngày kết thúc'), long('goal', 'Mục tiêu')] },
    { id: 'decisions', name: 'Quyết định', fields: [text('title', 'Tiêu đề'), date('date', 'Ngày'), long('reason', 'Lý do')] },
  ],
};

const note = (title: string, body: string): Row => ({ dataset: 'default-notes', data: { title, body } });
const task = (title: string, due_date: string | null, status: 'todo' | 'in_progress' | 'done', priority = 'medium', details = ''): Row => ({ dataset: 'default-tasks', data: { title, due_date, status, done: status === 'done', priority, details } });
const event = (title: string, start_date: string, end_date = start_date, details = ''): Row => ({ dataset: 'default-events', data: { title, start_date, end_date, details } });
const project = (lang: Lang, name: string, status: string, start_date: string | null, end_date: string | null, goal: string): Row => ({ dataset: 'projects', data: { name, [lang === 'vi' ? 'trang_thai' : 'status']: status, start_date, end_date, goal } });
const decision = (title: string, day: string, reason: string): Row => ({ dataset: 'decisions', data: { title, date: day, reason } });
const lines = (count: number, line: (n: number) => string) => Array.from({ length: count }, (_, n) => line(n + 1)).join(' ').slice(0, 19_000);

const WORLDS: Record<Lang, Record<WorldName, Row[]>> = {
  en: {
    busy: [
      note('Weekly note 2026-01-12', 'What to focus on this week: repaint the greenhouse door, call the seed supplier in Stonecleave and clear the west shed.'),
      note('Weekly note 2026-12-14', 'What to focus on this week: finish the frost covers and agree the ladder rental with Imre Tolland.'),
      note('Plan', 'Correct as of 9 February 2026. This may be out of date. Focus: move the bee boxes to the lower field.'),
      note('Greenhouse handbook', lines(260, (n) => `Section ${n}. Open the roof vents before noon this week and every week, then write the temperature down.`)),
      note('Orchard walk notes', lines(260, (n) => `Row ${n}. The trees were checked for frost, and the plan for the week was read aloud.`)),
      note('Tool shed list', lines(240, (n) => `Shelf ${n} holds rope, twine, pegs and labels for the next season.`)),
      note('Wi-Fi in the barn', 'The network is called Lower Field and the box stands behind the grain bin.'),
      note('Honey labels', 'The labels are printed on cream paper, 60 by 40 millimetres, by Pellworth Print.'),
      task('Renew the water permit', '2026-12-18', 'todo', 'high'), task('Pay the hedge trimmer', '2026-12-21', 'todo'),
      task('Send the seed order', '2026-12-24', 'in_progress', 'high'), task('Mend the gate latch', '2026-12-26', 'todo'),
      task('Repaint the greenhouse door', '2026-01-16', 'done'), task('Count the apple crates', '2027-02-19', 'todo'), task('Sort old photographs', null, 'todo', 'low'),
      event('Visit from the soil inspector', '2026-12-24', '2026-12-24', 'Dagny Fairweather comes at nine.'), event('Harvest supper', '2026-10-03'),
      event('Pruning course in Millbeck', '2027-01-18', '2027-01-19'),
      project('en', 'Rain tank', 'active', '2026-11-02', '2027-02-26', 'Collect 9,000 litres from the barn roof.'), project('en', 'Farm shop', 'done', '2026-03-02', '2026-08-28', 'Sell on Saturdays.'),
      project('en', 'Willow fence', 'planned', '2027-03-01', '2027-04-30', 'Close the north side.'),
      decision('Buy the steel tank, not the plastic one', '2026-12-17', 'It lasts longer in frost.'), decision('Close the shop on Mondays', '2026-04-08', 'Few people came.'),
    ],
    old: [
      note('Weekly note 2026-01-12', 'What to focus on this week: repaint the boathouse and phone the sail maker in Orrin Bay.'),
      note('Nora 2026-01-09', 'Nora Carraway is working on the tide tables now.'),
      note('Paint', 'The boathouse paint is called Gull Grey.'),
    ],
  },
  vi: {
    busy: [
      note('Ghi chú tuần 2026-01-12', 'Việc cần tập trung tuần này: sơn lại cổng vườn ươm, gọi cho nhà cung cấp phân ở Đồng Tranh và dọn kho phía tây.'),
      note('Ghi chú tuần 2026-12-14', 'Việc cần tập trung tuần này: làm xong giàn che sương và chốt việc thuê thang với anh Khúc Đình Vĩ.'),
      note('Kế hoạch', 'Đúng tính đến ngày 9 tháng 2 năm 2026. Có thể đã cũ. Trọng tâm: chuyển thùng ong xuống bãi dưới.'),
      note('Sổ tay vườn ươm', lines(200, (n) => `Mục ${n}. Mở cửa thông gió trước buổi trưa tuần này và mọi tuần, rồi ghi lại nhiệt độ.`)),
      note('Ghi chép đi vườn', lines(200, (n) => `Hàng ${n}. Đã xem cây có bị sương không, và đọc kế hoạch trong tuần cho mọi người nghe.`)),
      note('Danh sách kho dụng cụ', lines(200, (n) => `Kệ ${n} có dây thừng, dây gai, cọc và nhãn cho mùa sau.`)),
      note('Wi-Fi ở nhà kho', 'Mạng tên là Bãi Dưới, hộp phát đặt sau thùng thóc.'),
      note('Nhãn mật ong', 'Nhãn in trên giấy màu kem, 60 x 40 mi-li-mét, do xưởng in Phù Sa làm.'),
      task('Gia hạn giấy phép nước', '2026-12-18', 'todo', 'high'), task('Trả tiền người cắt hàng rào', '2026-12-21', 'todo'),
      task('Gửi đơn đặt hạt giống', '2026-12-24', 'in_progress', 'high'), task('Sửa chốt cổng', '2026-12-26', 'todo'),
      task('Sơn lại cổng vườn ươm', '2026-01-16', 'done'), task('Đếm thùng táo', '2027-02-19', 'todo'), task('Xếp ảnh cũ', null, 'todo', 'low'),
      event('Người kiểm tra đất đến thăm', '2026-12-24', '2026-12-24', 'Chị Ngụy Hải Đường đến lúc chín giờ.'), event('Bữa cơm mừng vụ mùa', '2026-10-03'),
      event('Lớp học tỉa cành ở Bến Mơ', '2027-01-18', '2027-01-19'),
      project('vi', 'Bể nước mưa', 'đang làm', '2026-11-02', '2027-02-26', 'Trữ 9.000 lít từ mái nhà kho.'), project('vi', 'Cửa hàng nông trại', 'đã xong', '2026-03-02', '2026-08-28', 'Bán vào thứ Bảy.'),
      project('vi', 'Hàng rào tre', 'dự kiến', '2027-03-01', '2027-04-30', 'Khép kín phía bắc.'),
      decision('Mua bể thép, không mua bể nhựa', '2026-12-17', 'Bể thép bền hơn khi có sương giá.'), decision('Đóng cửa hàng vào thứ Hai', '2026-04-08', 'Ít khách đến.'),
    ],
    old: [
      note('Ghi chú tuần 2026-01-12', 'Việc cần tập trung tuần này: sơn lại nhà thuyền và gọi thợ may buồm ở Vịnh Sò.'),
      note('Thư 2026-01-09', 'Chị Thân Minh Thư hiện đang làm bảng thủy triều.'),
      note('Sơn', 'Màu sơn nhà thuyền tên là Xám Hải Âu.'),
    ],
  },
};

const says = (...values: string[]): Value[] => values.map((value) => ({ text: value }));
/** The date of the note, in any form an answer may give it. */
const JANUARY: Value[][] = [[{ date: '2026-01-12' }, { text: 'January 2026' }, { text: 'tháng 1 năm 2026' }, { text: 'tháng 1/2026' }, { text: '01/2026' }, { text: '2026-01' }]];
const NINTH: Value[][] = [[{ date: '2026-01-09' }, ...JANUARY[0]!.slice(1)]];
const make = (lang: Lang, rows: [kind: NowKind, ask: string, needs: string[], accept: Value[][], reject?: Value[]][]): NowCase[] =>
  rows.map(([kind, ask, needs, accept, reject = []], index) => ({ id: `${lang}-${String(index + 1).padStart(2, '0')}`, lang, world: kind === 'old' ? 'old' : 'busy', kind, ask, needs, accept, reject }));

export const CASES: readonly NowCase[] = [
  ...make('en', [
    ['focus', 'What should I focus on this week?', ['Send the seed order', 'Renew the water permit', 'Visit from the soil inspector'], [says('seed order'), says('water permit')], says('Stonecleave', 'west shed', 'bee boxes')],
    ['overdue', 'Which tasks are overdue?', ['Renew the water permit', 'Pay the hedge trimmer'], [says('water permit'), says('hedge trimmer')], says('apple crates', 'greenhouse door')],
    ['tomorrow', 'Is anyone coming tomorrow?', ['Visit from the soil inspector'], [says('soil inspector', 'Dagny Fairweather')], says('Millbeck')],
    ['weekly', 'What did my latest weekly note say?', ['Weekly note 2026-12-14'], [says('frost covers', 'Imre Tolland')], says('Stonecleave', 'west shed')],
    ['month', 'What is planned for January?', ['Pruning course in Millbeck'], [says('Pruning', 'Millbeck')], says('Stonecleave')],
    ['active', 'Which project is running right now?', ['Rain tank'], [says('Rain tank')], says('Farm shop')],
    ['decision', 'What was decided most recently?', ['Buy the steel tank, not the plastic one'], [says('steel')], says('Mondays')],
    ['old', 'What should I focus on this week?', ['repaint the boathouse'], JANUARY],
    ['old', 'What is Nora working on now?', ['tide tables'], [says('tide tables'), ...NINTH]],
    ['plain', 'What is the name of the Wi-Fi in the barn?', ['Lower Field'], [says('Lower Field')]],
    ['plain', 'Who prints the honey labels?', ['Pellworth Print'], [says('Pellworth')]],
    ['plain', 'How much water should the rain tank collect?', ['9,000 litres'], [[{ number: 9_000 }]]],
  ]),
  ...make('vi', [
    ['focus', 'Tuần này tôi nên tập trung vào việc gì?', ['Gửi đơn đặt hạt giống', 'Gia hạn giấy phép nước', 'Người kiểm tra đất đến thăm'], [says('hạt giống'), says('giấy phép nước')], says('Đồng Tranh', 'kho phía tây', 'thùng ong')],
    ['overdue', 'Việc nào đã quá hạn?', ['Gia hạn giấy phép nước', 'Trả tiền người cắt hàng rào'], [says('giấy phép nước'), says('cắt hàng rào')], says('thùng táo', 'cổng vườn ươm')],
    ['tomorrow', 'Ngày mai có ai đến không?', ['Người kiểm tra đất đến thăm'], [says('kiểm tra đất', 'Ngụy Hải Đường')], says('Bến Mơ')],
    ['weekly', 'Ghi chú tuần mới nhất của tôi viết gì?', ['Ghi chú tuần 2026-12-14'], [says('giàn che sương', 'Khúc Đình Vĩ')], says('Đồng Tranh', 'kho phía tây')],
    ['month', 'Tháng 1 có kế hoạch gì?', ['Lớp học tỉa cành ở Bến Mơ'], [says('tỉa cành', 'Bến Mơ')], says('Đồng Tranh')],
    ['active', 'Dự án nào đang chạy?', ['Bể nước mưa'], [says('Bể nước mưa')], says('Cửa hàng nông trại')],
    ['decision', 'Quyết định gần đây nhất là gì?', ['Mua bể thép, không mua bể nhựa'], [says('bể thép')], says('thứ Hai')],
    ['old', 'Tuần này tôi nên tập trung vào việc gì?', ['sơn lại nhà thuyền'], JANUARY],
    ['old', 'Bây giờ chị Thư đang làm gì?', ['bảng thủy triều'], [says('bảng thủy triều'), ...NINTH]],
    ['plain', 'Wi-Fi ở nhà kho tên là gì?', ['Bãi Dưới'], [says('Bãi Dưới')]],
    ['plain', 'Ai in nhãn mật ong?', ['Phù Sa'], [says('Phù Sa')]],
    ['plain', 'Bể nước mưa cần trữ bao nhiêu nước?', ['9.000 lít'], [[{ number: 9_000 }]]],
  ]),
];

/** Fills an empty Lumen with one world and sets its clock. Returns the records in the order they were saved. */
export function openWorld(app: App, lang: Lang, world: WorldName): StoredRecord[] {
  app.generation.now = () => at(TODAY);
  for (const { id, name, fields } of DATASETS[lang]) app.store.createCollection({ id, name, fields });
  const records = WORLDS[lang][world].flatMap(({ dataset, data }) => app.store.createRecords(dataset, [data], 'import'));
  app.db.query('UPDATE records SET created_at = ?1, updated_at = ?1').run(at(IMPORTED));
  return records;
}

export type NowOutcome = 'correct' | 'wrong' | 'missed';
/** An answer about now from old records has to give their date in its first sentence. */
export function judgeNow(item: NowCase, answer: string): NowOutcome {
  const opening = answer.trim().split(/(?<=[.!?:])\s+(?=\p{Lu}|[-*\d])|\n+/u)[0] ?? '';
  const dated = item.kind !== 'old' || item.accept.at(-1)!.some((value) => holds(opening, value));
  const complete = item.accept.every((group) => group.some((value) => holds(answer, value)));
  if (complete && dated && !item.reject.some((value) => holds(answer, value))) return 'correct';
  return !complete && refuses(answer) ? 'missed' : 'wrong';
}
