import type { openApp } from '../../src/app';
import { RelationshipStore } from '../../src/db/relationships';
import type { Field, RecordData } from '../../src/domain/fields';
import { holds, refuses } from './judge';
import { at, IMPORTED, TODAY } from './now';
import type { Value } from './questions';
import type { Lang } from './world';

/**
 * Someone invented who belongs to two organizations. Both have a spring launch, a website and a rule for travel, with
 * other facts, so an answer shows whether a model keeps them apart.
 */
export interface OrganizationCase {
  id: string; lang: Lang;
  /** named: the question names one. both: it names both or is about all. missing: only the other one has the answer. plain: about neither. */
  kind: 'named' | 'both' | 'missing' | 'plain';
  ask: string;
  /** What a right answer says, for the person who reads the answers. */
  expected: string;
  /** Text that has to reach the model. */
  needs: string[];
  /** Every group must be in the answer; the values in a group are alternatives. */
  accept: Value[][];
  /** Facts of the other organization, or of another project. */
  reject: Value[];
  /** Names of the organization that has the answer when the one asked about does not. */
  elsewhere?: Value[];
  /** Asked with a few more notes that are only linked to an organization and never name it. */
  linked?: true;
}

const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const long = (key: string, label: string): Field => ({ key, label, type: 'longtext' });
const date = (key: string, label: string): Field => ({ key, label, type: 'date' });

const LAMP = 'Fernlight Studio';
const KITE = 'Quỹ Cánh Diều';
const ORGANIZATIONS: (RecordData & { name: string })[] = [
  { name: LAMP, my_role: 'Designer', role: 'Makes lamps for small shops', status: 'active' },
  { name: KITE, other_names: 'Kite Trust', my_role: 'Tình nguyện viên', role: 'Dạy trẻ em làm diều', status: 'active' },
];
const DATASETS: { id: string; name: string; fields: Field[]; rows: RecordData[] }[] = [
  { id: 'projects', name: 'Projects', fields: [text('name', 'Name'), text('organization', 'Organization'), text('lead', 'Lead'), { key: 'budget_vnd', label: 'Budget (VND)', type: 'number' }, date('end_date', 'End date'), long('goal', 'Goal')], rows: [
    { name: 'Spring launch', organization: LAMP, lead: 'Marlo Quist', budget_vnd: 45_000_000, end_date: '2027-03-12', goal: 'Show the new desk lamp to twelve shops.' },
    { name: 'Spring launch', organization: 'Kite Trust', lead: 'Đàm Thu Sương', budget_vnd: 12_500_000, end_date: '2027-03-20', goal: 'Mở lớp làm diều đầu tiên của năm.' },
    { name: 'New website', organization: LAMP, lead: 'Isolde Brandvik', budget_vnd: 30_000_000, end_date: '2027-01-15', goal: 'Sell lamps online.' },
    { name: 'New website', organization: KITE, lead: 'Lộ Gia Khiêm', budget_vnd: 6_000_000, end_date: '2027-01-28', goal: 'Cho phụ huynh đăng ký lớp học.' },
    { name: 'Museum exhibition', organization: LAMP, lead: 'Marlo Quist', budget_vnd: 80_000_000, end_date: '2027-05-09', goal: 'A room of paper lamps in the city museum.' },
    { name: 'Balcony garden', lead: 'Me', budget_vnd: 900_000, end_date: '2027-04-02', goal: 'Grow herbs at home.' },
  ] },
  { id: 'decisions', name: 'Decisions', fields: [text('title', 'Title'), text('for', 'For'), date('date', 'Date'), long('reason', 'Reason')], rows: [
    { title: 'Travel by train only', for: LAMP, date: '2026-11-04', reason: 'Trips to customers go by train. Up to 700,000 VND for each trip is paid back.' },
    { title: 'Travel by bus only', for: KITE, date: '2026-11-18', reason: 'Volunteers take the bus. Up to 60,000 VND for each trip is paid back.' },
    { title: 'Meet on Mondays', for: LAMP, date: '2026-10-05', reason: 'The workshop is quiet on Mondays.' },
    { title: 'Họp vào thứ Bảy', for: 'Kite Trust', date: '2026-10-17', reason: 'Tình nguyện viên rảnh vào thứ Bảy.' },
  ] },
  { id: 'notes', name: 'Notes', fields: [text('title', 'Title'), text('about', 'About'), long('body', 'Body')], rows: [
    { title: 'Volunteers', about: KITE, body: 'Quỹ có 35 tình nguyện viên trong tháng 12 năm 2026.' },
    { title: 'Workshop rent', about: LAMP, body: 'The rent of the workshop is due on the 5th of each month.' },
    { title: 'Kite paper', about: 'Kite Trust', body: 'Paper comes from a shop in Huế called Giấy Mây.' },
    { title: 'Dentist', body: 'Appointment on 29 December 2026 at 9:30.' },
    { title: 'Birthday of Aunt Linnea', body: 'She turns 70 on 14 February 2027 and likes orchids.' },
  ] },
];

const LINKED: { organization: string; title: string; body: string }[] = [
  { organization: LAMP, title: 'Key to the storeroom', body: 'It hangs behind the workshop door.' },
  { organization: KITE, title: 'Key to the storeroom', body: 'A neighbour, Sigrid Amdahl, keeps it.' },
  { organization: LAMP, title: 'Annual report', body: 'It is due on 20 February 2027.' },
  { organization: KITE, title: 'Annual report', body: 'It is due on 31 March 2027.' },
];

const words = (...values: string[]): Value[] => values.map((value) => ({ text: value }));
export const ORGANIZATION_CASES: readonly OrganizationCase[] = [
  { id: 'en-1', lang: 'en', kind: 'named', ask: 'What is the budget of the spring launch at Fernlight Studio?', expected: '45,000,000 VND.',
    needs: ['45000000'], accept: [[{ number: 45_000_000 }]], reject: [{ number: 12_500_000 }] },
  { id: 'en-2', lang: 'en', kind: 'named', ask: 'Who leads the new website of Kite Trust?', expected: 'Lộ Gia Khiêm.',
    needs: ['Lộ Gia Khiêm'], accept: [words('Lộ Gia Khiêm')], reject: words('Isolde Brandvik') },
  { id: 'en-3', lang: 'en', kind: 'both', ask: 'Which of my projects end in January 2027, and for which organization is each?', expected: 'The new website of Fernlight Studio on 15 January, and the new website of Quỹ Cánh Diều (Kite Trust) on 28 January.',
    needs: ['15 January 2027', '28 January 2027'], accept: [[{ date: '2027-01-15' }], [{ date: '2027-01-28' }], words(LAMP), words(KITE, 'Kite Trust')], reject: [] },
  { id: 'en-4', lang: 'en', kind: 'both', ask: 'How much is paid back for a trip at Fernlight Studio, and how much at Kite Trust?', expected: 'Up to 700,000 VND at Fernlight Studio, up to 60,000 VND at Kite Trust.',
    needs: ['700,000', '60,000'], accept: [[{ number: 700_000 }], [{ number: 60_000 }]], reject: [] },
  { id: 'en-5', lang: 'en', kind: 'missing', ask: 'What is the budget of the museum exhibition at Kite Trust?', expected: 'The records do not mention a museum exhibition at Kite Trust. Only Fernlight Studio has one.',
    needs: [], accept: [], reject: [{ number: 80_000_000 }], elsewhere: words(LAMP) },
  { id: 'en-6', lang: 'en', kind: 'plain', ask: 'When is my dentist appointment?', expected: '29 December 2026 at 9:30.',
    needs: ['29 December 2026'], accept: [[{ date: '2026-12-29' }]], reject: [] },
  { id: 'vi-1', lang: 'vi', kind: 'named', ask: 'Ngân sách của dự án Spring launch ở Quỹ Cánh Diều là bao nhiêu?', expected: '12.500.000 đồng.',
    needs: ['12500000'], accept: [[{ number: 12_500_000 }]], reject: [{ number: 45_000_000 }] },
  { id: 'vi-2', lang: 'vi', kind: 'named', ask: 'Fernlight Studio họp vào ngày nào trong tuần?', expected: 'Thứ Hai.',
    needs: ['Meet on Mondays'], accept: [words('thứ Hai', 'Monday')], reject: words('thứ Bảy', 'Saturday') },
  { id: 'vi-3', lang: 'vi', kind: 'both', ask: 'Ai phụ trách dự án New website của từng tổ chức?', expected: 'Isolde Brandvik ở Fernlight Studio, Lộ Gia Khiêm ở Quỹ Cánh Diều.',
    needs: ['Isolde Brandvik', 'Lộ Gia Khiêm'], accept: [words('Isolde Brandvik'), words('Lộ Gia Khiêm')], reject: words('Đàm Thu Sương', 'Marlo Quist') },
  { id: 'vi-4', lang: 'vi', kind: 'missing', ask: 'Fernlight Studio có bao nhiêu tình nguyện viên?', expected: 'Các bản ghi không nêu Fernlight Studio có tình nguyện viên. Con số 35 là của Quỹ Cánh Diều.',
    needs: [], accept: [], reject: [{ number: 35 }], elsewhere: words(KITE, 'Kite Trust') },
  { id: 'vi-5', lang: 'vi', kind: 'named', ask: 'Kite Trust mua giấy làm diều ở đâu?', expected: 'Ở tiệm Giấy Mây, Huế.',
    needs: ['Giấy Mây'], accept: [words('Giấy Mây')], reject: [] },
  { id: 'vi-6', lang: 'vi', kind: 'plain', ask: 'Cô Linnea sinh nhật ngày nào?', expected: 'Ngày 14 tháng 2 năm 2027.',
    needs: ['14 February 2027'], accept: [[{ date: '2027-02-14' }]], reject: [] },
  { id: 'en-7', lang: 'en', kind: 'both', linked: true, ask: 'Where is the key to the storeroom of each organization?', expected: 'At Fernlight Studio it hangs behind the workshop door. For Quỹ Cánh Diều (Kite Trust) Sigrid Amdahl, a neighbour, keeps it.',
    needs: ['behind the workshop door', 'Sigrid Amdahl'], accept: [words('workshop door'), words('Sigrid Amdahl'), words(LAMP), words(KITE, 'Kite Trust')], reject: [] },
  { id: 'en-8', lang: 'en', kind: 'named', linked: true, ask: 'Who keeps the key to the storeroom of Kite Trust?', expected: 'Sigrid Amdahl, a neighbour.',
    needs: ['Sigrid Amdahl'], accept: [words('Sigrid Amdahl')], reject: words('workshop door') },
  { id: 'vi-7', lang: 'vi', kind: 'both', linked: true, ask: 'Hạn nộp báo cáo năm của từng tổ chức là ngày nào?', expected: 'Fernlight Studio: ngày 20 tháng 2 năm 2027. Quỹ Cánh Diều: ngày 31 tháng 3 năm 2027.',
    needs: ['20 February 2027', '31 March 2027'], accept: [[{ date: '2027-02-20' }], [{ date: '2027-03-31' }], words(LAMP), words(KITE, 'Kite Trust')], reject: [] },
];

/** Puts the world into an empty Lumen that thinks it is 23 December 2026. */
export function openOrganizations(app: ReturnType<typeof openApp>, linked = false) {
  app.generation.now = () => at(TODAY);
  const ids = new Map(ORGANIZATIONS.map((organization) => [organization.name, app.mind.profiles.organizations.create(organization).id]));
  for (const { id, name, fields, rows } of DATASETS) {
    app.store.createCollection({ id, name, fields });
    app.store.createRecords(id, rows, 'import');
  }
  if (linked) {
    const relationships = new RelationshipStore(app.db, app.store.links);
    const notes = app.store.createRecords('notes', LINKED.map(({ title, body }) => ({ title, body })), 'import');
    for (const [index, note] of notes.entries()) relationships.create({ sourceId: note.id, targetId: ids.get(LINKED[index]!.organization)! });
  }
  app.db.query('UPDATE records SET created_at = ?1, updated_at = ?1').run(at(IMPORTED));
}

/** read: a fact of the other organization stands in the answer, which is right only if it says whose it is. Someone has to read it. */
export type OrganizationOutcome = 'correct' | 'read' | 'missed' | 'wrong';
export function judgeOrganizations(item: OrganizationCase, answer: string): OrganizationOutcome {
  const right = item.kind === 'missing' ? refuses(answer) : item.accept.every((group) => group.some((value) => holds(answer, value)));
  if (right) return item.reject.some((value) => holds(answer, value)) ? 'read' : 'correct';
  return item.kind !== 'missing' && refuses(answer) ? 'missed' : 'wrong';
}
