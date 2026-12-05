import type { Random } from '../random';
import type { TruthEntity, TruthFact } from '../truth';

export type Language = 'en' | 'vi';

export interface RenderedSentence {
  text: string;
  language: Language;
  /** Verbatim fragments a reader must preserve for the fact to be recoverable. */
  evidence: string[];
}

const purposeVi: Record<string, string> = {
  'consulting fees': 'phí tư vấn',
  'equipment import': 'nhập khẩu thiết bị',
  'loan repayment': 'trả nợ vay',
  'service retainer': 'phí dịch vụ định kỳ',
  'commodity purchase': 'mua hàng hóa',
};
const monthsEn = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function group(value: number, separator: string): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

export function formatAmount(
  random: Random,
  amount: number,
  currency: string,
  language: Language
): string {
  if (language === 'vi') {
    const grouped = group(amount, '.');
    return currency === 'VND' && random.chance(0.5)
      ? `${grouped} đồng`
      : `${grouped} ${currency}`;
  }
  const grouped = group(amount, ',');
  if (currency === 'USD' && random.chance(0.5)) return `$${grouped}`;
  return random.chance(0.5)
    ? `${currency} ${grouped}`
    : `${grouped} ${currency}`;
}

export function formatDate(
  random: Random,
  iso: string,
  language: Language
): string {
  const [year, month, day] = iso.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  if (language === 'vi') {
    return random.chance(0.5)
      ? `${dd}/${mm}/${year}`
      : `ngày ${day} tháng ${month} năm ${year}`;
  }
  const style = random.int(0, 2);
  if (style === 0) return iso;
  if (style === 1) return `${day} ${monthsEn[month - 1]} ${year}`;
  return `${monthsEn[month - 1]} ${day}, ${year}`;
}

/** Renders one fact as a sentence in the requested language with varied number and date formats. */
export function renderFact(
  random: Random,
  fact: TruthFact,
  entities: ReadonlyMap<string, TruthEntity>,
  language: Language
): RenderedSentence {
  const name = (index: number) =>
    entities.get(fact.entityIds[index] ?? '')?.name ?? '';
  const values = fact.values;
  const date = (key: string) =>
    formatDate(random, String(values[key]), language);
  let text: string;
  let evidence: string[];
  switch (fact.kind) {
    case 'officer_of':
      text =
        language === 'vi'
          ? `${name(0)} là cán bộ tuân thủ của ${name(1)}.`
          : `${name(0)} serves as compliance officer of ${name(1)}.`;
      evidence = [name(0), name(1)];
      break;
    case 'director_of':
      text =
        language === 'vi'
          ? `${name(0)} là thành viên ban giám đốc của ${name(1)}.`
          : `${name(0)} sits on the board of directors of ${name(1)}.`;
      evidence = [name(0), name(1)];
      break;
    case 'holds_account': {
      const opened = date('opened');
      text =
        language === 'vi'
          ? `${name(0)} có tài khoản số ${name(1)} tại ${name(2)}, mở ${opened}.`
          : `${name(0)} holds account no. ${name(1)} at ${name(2)}, opened ${opened}.`;
      evidence = [name(0), name(1), name(2), opened];
      break;
    }
    case 'transfer': {
      const when = date('date');
      const amount = formatAmount(
        random,
        Number(values.amount),
        String(values.currency),
        language
      );
      const purpose = String(values.purpose);
      text =
        language === 'vi'
          ? `Ngày ${when}, tài khoản ${name(0)} đã chuyển ${amount} cho ${name(1)} (mã ${name(2)}) để thanh toán ${purposeVi[purpose] ?? purpose}.`
          : `On ${when}, account ${name(0)} paid ${amount} to ${name(1)} (ref. ${name(2)}) for ${purpose}.`;
      evidence = [name(0), amount, name(1), name(2)];
      break;
    }
    case 'filed_report': {
      const filed = date('filed');
      text =
        language === 'vi'
          ? `${name(0)} đã nộp báo cáo ${name(1)} theo quy định ${name(2)} vào ${filed}.`
          : `${name(0)} filed report ${name(1)} under rule ${name(2)} on ${filed}.`;
      evidence = [name(0), name(1), name(2), filed];
      break;
    }
    case 'flagged':
      text =
        language === 'vi'
          ? `Giao dịch ${name(0)} đã bị ${name(2)} gắn cờ theo quy định ${name(1)}.`
          : `Transaction ${name(0)} was flagged under rule ${name(1)} by ${name(2)}.`;
      evidence = [name(0), name(1), name(2)];
      break;
    default:
      throw new TypeError(`Unsupported fact kind ${fact.kind}`);
  }
  return { text, language, evidence: [text, ...evidence] };
}

const fillerEn = [
  'This document is provided for internal review only.',
  'Please retain a copy for the annual audit file.',
  'Figures are unaudited and subject to change.',
  'Questions may be directed to the compliance desk.',
];
const fillerVi = [
  'Tài liệu này chỉ dùng cho mục đích rà soát nội bộ.',
  'Vui lòng lưu một bản sao vào hồ sơ kiểm toán hằng năm.',
  'Số liệu chưa được kiểm toán và có thể thay đổi.',
  'Mọi thắc mắc xin liên hệ bộ phận tuân thủ.',
];

/** Irrelevant boilerplate that readers and extractors must tolerate. */
export function filler(random: Random, language: Language): string {
  return random.pick(language === 'vi' ? fillerVi : fillerEn);
}

/** Folds Vietnamese diacritics to ASCII capitals, matching what the bitmap scan font can draw. */
export function foldForScan(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase()
    .replace(/[^\x20-\x5f]/g, ' ');
}
