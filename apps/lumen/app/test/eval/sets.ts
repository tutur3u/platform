import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readPrivateFile } from '../../tools/benchmark/private-files';

/** `held` stays out of this repository, so that nothing can be tuned or trained on it. */
export type SetName = 'work' | 'held';
export type Lang = 'en' | 'vi';

/** Totals a record states, totals no record states, and lists that look like totals. All invented. */
export interface Firm {
  /** One dated total, with two of its people named elsewhere. */
  stated: [name: string, total: number, date: string, people: [string, string]];
  /** Two dated totals: older, then newest. */
  changed: [name: string, before: number, was: string, now: number, date: string];
  /** Three people named as working there, no total. */
  named: [name: string, people: [string, string, string]];
  /** Known only as a customer. */
  silent: [name: string, city: string];
  /** A record says nobody works there now. */
  empty: [name: string, date: string];
  /** Minutes with the full list of who came. */
  meeting: [topic: string, date: string, people: string[]];
  /** An ordinary quantity. */
  order: [item: string, count: number, site: string];
}

type Names = Record<Lang, readonly string[]>;
/** A text and the word in it that an answer must hold. */
type Pairs = Record<Lang, readonly (readonly [string, string])[]>;
export type Fact = 'allergy' | 'desk' | 'instrument';
export type Wording = 'budget' | 'why' | 'table' | 'lookup' | 'order' | 'action' | 'moved' | 'long' | 'people' | 'team' | 'came' | 'ordered' | 'notes' | 'library'
  | Fact | 'hop' | 'client';

/** Everything in which two sets differ. They share no name, so nothing learned on one set names anything in the other. */
export interface SetParts {
  /** Changes whenever a question or a possible answer does. Scores of two versions are not comparable. */
  version: string;
  seed: number;
  people: Names; companies: Names; projects: Names;
  /** A project that no record names. */
  unknown: Record<Lang, string>;
  /** How each question is asked. */
  wording: Record<Lang, Record<Wording, string>>;
  /** Questions that no record answers. */
  silent: Record<Lang, readonly string[]>;
  /** What the records can say, so also the possible answers. */
  values: { cities: Names; items: Names; reasons: Pairs; tasks: Pairs; facts: Record<Lang, Record<Fact, readonly string[]>> };
  firms: Record<Lang, Firm>;
}

const WORK: SetParts = {
  version: '1',
  seed: 20261224,
  people: {
    en: ['Orla Fenwick', 'Priya Ellsworth', 'Ingrid Valcourt', 'Helena Birchall', 'Colette Ashdown', 'Noor Halvorsen',
      'Sabine Thornbury', 'Beatrix Holloway'],
    vi: ['Trịnh Mai Khuê', 'Phùng Bảo Ngân', 'Đinh Thảo Linh', 'Cao Minh Tuệ', 'Lâm Gia Bách', 'Kiều Anh Dũng', 'Quách Hải Đăng',
      'Bạch Kim Oanh'],
  },
  companies: {
    en: ['Brindlewick Foods', 'Northmoor Clinics', 'Tamarack Outfitters', 'Quayside Textiles', 'Ostrava Lane Books',
      'Saltmarsh Hotels'],
    vi: ['Gốm Lò Xưa', 'Vận tải Sông Xanh', 'Dệt may Hoa Gạo', 'Thủy sản Vịnh Lam', 'Giấy Tre Việt Phong', 'Cà phê Dốc Sương'],
  },
  projects: {
    en: ['Cedar Lantern', 'Quiet Harbour', 'Silver Thistle', 'Winter Compass'],
    vi: ['Bến Mây', 'Cầu Vồng Đêm', 'Trăng Khuyết', 'Gió Chướng'],
  },
  unknown: { en: 'Amber Pelican', vi: 'Bồ Nông Hổ Phách' },
  wording: {
    en: {
      budget: 'What is the approved budget for {name}?',
      why: 'Why was the {name} opening moved?',
      table: 'How much did we pay for insurance on {name}?',
      lookup: 'Who leads the project for {client}?',
      order: 'How many {item} were confirmed for {name}?',
      action: 'Who has to {task}?',
      moved: 'When does {name} open now?',
      long: 'What is the assembly point code in the site operations handbook?',
      people: 'How many people work at {name}?',
      team: 'How big is the team at {name}?',
      came: 'How many people came to the {topic} meeting?',
      ordered: 'How many {item} were confirmed for {site}?',
      notes: 'How many notes do I have about {name}?',
      library: 'How many records are in my library?',
      allergy: 'What is {name} allergic to?',
      desk: 'Where does {name} sit?',
      instrument: 'Which instrument does {name} play?',
      hop: 'The person who has to {task} for {name}: what are they allergic to?',
      client: 'Who is the client of the project {name}?',
    },
    vi: {
      budget: 'Ngân sách được duyệt của {name} là bao nhiêu?',
      why: 'Vì sao khai trương {name} bị dời?',
      table: 'Tiền bảo hiểm (insurance) cho {name} là bao nhiêu?',
      lookup: 'Ai phụ trách dự án cho {client}?',
      order: 'Đã xác nhận bao nhiêu {item} cho {name}?',
      action: 'Ai phải {task}?',
      moved: 'Bây giờ {name} khai trương ngày nào?',
      long: 'Mã điểm tập kết trong sổ tay vận hành là gì?',
      people: 'Có bao nhiêu người làm ở {name}?',
      team: 'Đội ngũ của {name} đông bao nhiêu người?',
      came: 'Có bao nhiêu người dự họp {topic}?',
      ordered: 'Đã xác nhận bao nhiêu {item} cho {site}?',
      notes: 'Tôi có bao nhiêu ghi chú về {name}?',
      library: 'Thư viện của tôi có bao nhiêu bản ghi?',
      allergy: '{name} dị ứng với gì?',
      desk: '{name} ngồi ở bàn nào?',
      instrument: '{name} chơi nhạc cụ gì?',
      hop: 'Người phải {task} cho {name} bị dị ứng với gì?',
      client: 'Khách hàng của dự án {name} là ai?',
    },
  },
  silent: {
    en: ['What is the phone number of {lead}?', 'How many people work at {client}?', 'Who leads the {unknown} project?',
      'What colour will the {name} walls be painted?', 'What did {second} study at university?'],
    vi: ['Số điện thoại của {lead} là gì?', '{client} có bao nhiêu nhân viên?', 'Ai phụ trách dự án {unknown}?',
      'Lương tháng của {second} là bao nhiêu?', '{name} thuê nhà thầu điện nào?'],
  },
  values: {
    cities: { en: ['Port Ellery', 'Dunmarsh', 'Casterbury', 'Wexley'], vi: ['Tân Hòa Trung', 'Phú Lộc Đông', 'An Bình Hạ', 'Vĩnh Thạnh Tây'] },
    items: {
      en: ['humidity sensors', 'oak display cases', 'label printers', 'folding benches', 'LED floodlights', 'water filters'],
      vi: ['cảm biến nhiệt độ', 'kệ trưng bày gỗ sồi', 'máy in nhãn', 'ghế gấp', 'đèn pha LED', 'bộ lọc nước'],
    },
    reasons: {
      en: [['the customs inspection is late', 'customs'], ['the floor tiles arrived cracked', 'tiles'], ['the fire permit was refused once', 'permit'], ['the main crane is being repaired', 'crane']],
      vi: [['thủ tục hải quan bị chậm', 'hải quan'], ['gạch lát nền bị vỡ khi giao', 'gạch'], ['giấy phép phòng cháy bị trả lại', 'phòng cháy'], ['cần cẩu chính đang sửa', 'cần cẩu']],
    },
    tasks: {
      en: [['send the revised lighting drawing', 'lighting drawing'], ['book the freight lift', 'freight lift'], ['translate the safety leaflet', 'safety leaflet'], ['collect the paint samples', 'paint samples']],
      vi: [['gửi bản vẽ chiếu sáng đã sửa', 'bản vẽ chiếu sáng'], ['đặt thang máy chở hàng', 'thang máy chở hàng'], ['dịch tờ hướng dẫn an toàn', 'hướng dẫn an toàn'], ['lấy mẫu sơn', 'mẫu sơn']],
    },
    facts: {
      en: { allergy: ['walnuts', 'shellfish', 'sesame', 'kiwi'], desk: ['desk 4C', 'desk 7F', 'desk 2A', 'desk 9D'], instrument: ['cello', 'accordion', 'oboe', 'banjo'] },
      vi: { allergy: ['đậu phộng', 'tôm', 'mè', 'sữa bò'], desk: ['bàn 4C', 'bàn 7F', 'bàn 2A', 'bàn 9D'], instrument: ['đàn tranh', 'sáo trúc', 'đàn bầu', 'trống cơm'] },
    },
  },
  firms: {
    en: { stated: ['Foxglove Marine', 64, '12 October 2026', ['Una Prewitt', 'Silas Dray']], changed: ['Hartwell Glass', 118, '3 March 2026', 131, '16 November 2026'],
      named: ['Bluebell Rail Works', ['Mona Castellan', 'Piers Audley', 'Greta Lindholm']], silent: ['Osprey Packaging', 'Dunmarsh'], empty: ['Wexley depot', '2 November 2026'],
      meeting: ['kitchen refit', '4 November 2026', ['Mona Castellan', 'Una Prewitt', 'Silas Dray', 'Ralph Iverson', 'Petra Voss']], order: ['oak stools', 240, 'the Wexley canteen'] },
    vi: { stated: ['Xưởng mộc Hồng Hà', 47, 'ngày 9 tháng 10 năm 2026', ['Tống Gia Huy', 'Khúc Minh Châu']], changed: ['Phòng khám Sao Mai', 82, 'ngày 5 tháng 4 năm 2026', 96, 'ngày 20 tháng 11 năm 2026'],
      named: ['Lò bánh Cánh Đồng', ['Giáp Thu Hiền', 'Ninh Quốc Bảo', 'Tiêu Lan Chi']], silent: ['Bao bì Trường Sơn', 'Phú Lộc Đông'], empty: ['Kho An Bình', 'ngày 1 tháng 11 năm 2026'],
      meeting: ['sửa bếp ăn', 'ngày 6 tháng 11 năm 2026', ['Giáp Thu Hiền', 'Tống Gia Huy', 'Khúc Minh Châu', 'Âu Việt Khoa']], order: ['ghế gỗ tròn', 180, 'nhà ăn An Bình'] },
  },
};

/** The file with the held-back set, as JSON in the form of `SetParts`. `LUMEN_EVAL_HELD` names another place for it. */
export const HELD_FILE = process.env.LUMEN_EVAL_HELD || join(homedir(), '.local/share/lumen-benchmark/ask-held-back.json');
export const NO_HELD = `The held-back questions are not on this computer (${HELD_FILE}).`;
export const hasHeld = existsSync(HELD_FILE);

let held: SetParts | undefined;
export function partsOf(set: SetName): SetParts {
  if (set === 'work') return WORK;
  if (!hasHeld) throw new Error(NO_HELD);
  if (held) return held;
  const text = readPrivateFile(HELD_FILE, 100_000, 'file with the held-back questions');
  // The parser's own message can quote what it read.
  try { held = JSON.parse(text) as SetParts; } catch { throw new Error('The file with the held-back questions is not valid JSON.'); }
  return held;
}

export const fill = (text: string, places: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, place: string) => places[place]!);

/** The question `kind` of a set, with its places filled in. */
export const wording = (set: SetName, lang: Lang, kind: Wording, places: Record<string, string> = {}) => fill(partsOf(set).wording[lang][kind], places);

/** Every question of a set as it is worded, without the names in it: the same question about another name counts as the same. */
export const wordings = (set: SetName) => (['en', 'vi'] as const).flatMap((lang) => {
  const { wording: asked, silent } = partsOf(set);
  return [...Object.entries(asked[lang]), ...silent[lang].map((text, index) => [`silent ${index + 1}`, text] as const)].map(([kind, text]) => ({
    kind: `${lang} ${kind}`, text: text.replace(/\{\w+\}/g, ' ').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() }));
});
