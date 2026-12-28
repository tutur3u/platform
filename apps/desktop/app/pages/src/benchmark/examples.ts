import type { BenchmarkLanguage } from './format';

/** What a case asks of a model. */
export type CaseKind = 'find' | 'combine' | 'count' | 'missing';

/** One invented question over invented notes, with an answer a fixed rule can check. */
export interface BenchmarkCase {
  id: string;
  language: BenchmarkLanguage;
  kind: CaseKind;
  notes: string;
  question: string;
  /** The answer needs one text out of every group. */
  needs: string[][];
  /** The answer may hold none of these. */
  never: string[];
}

/** What a model is told to reply when the notes do not hold the answer. */
export const NOT_FOUND: Record<BenchmarkLanguage, string> = { en: 'NOT FOUND', vi: 'KHÔNG CÓ' };

/** Shown on the Benchmark page, and asked in every test. All people, places and figures are invented. */
export const EXAMPLES: readonly BenchmarkCase[] = [
  {
    id: 'en-example-find', language: 'en', kind: 'find',
    notes: 'Harbour library, meeting notes. The reading room opens on 5 March. The café opens two weeks later. Lena Ortiz orders the shelves; Kofi Mensah signs the lease.',
    question: 'Who orders the shelves?', needs: [['Lena Ortiz', 'Lena']], never: ['Kofi'],
  },
  {
    id: 'en-example-combine', language: 'en', kind: 'combine',
    notes: 'Seed order. Tomato: 12 packets at 3 dollars each. Basil: 5 packets at 2 dollars each. Delivery is free above 40 dollars and costs 6 dollars below that.',
    question: 'What does the whole order cost in dollars, delivery included?', needs: [['46']], never: ['52'],
  },
  {
    id: 'en-example-missing', language: 'en', kind: 'missing',
    notes: 'Pottery class. Twelve places, Tuesdays at 18:30, in the old mill. Bring an apron. Clay is included.',
    question: 'What is the teacher’s name?', needs: [[NOT_FOUND.en]], never: [],
  },
  {
    id: 'vi-example-find', language: 'vi', kind: 'find',
    notes: 'Ghi chú họp thư viện Bến Cảng. Phòng đọc mở cửa ngày 5 tháng 3. Quán cà phê mở sau đó hai tuần. Chị Hạnh đặt kệ sách, anh Dũng ký hợp đồng thuê.',
    question: 'Ai đặt kệ sách?', needs: [['Hạnh']], never: ['Dũng'],
  },
  {
    id: 'vi-example-combine', language: 'vi', kind: 'combine',
    notes: 'Đơn đặt hạt giống. Cà chua: 12 gói, mỗi gói 30 nghìn đồng. Húng quế: 5 gói, mỗi gói 20 nghìn đồng. Miễn phí giao hàng cho đơn trên 400 nghìn đồng, dưới mức đó phí giao là 60 nghìn đồng.',
    question: 'Cả đơn hàng hết bao nhiêu nghìn đồng, tính cả phí giao hàng?', needs: [['460', '460.000']], never: ['520', '520.000'],
  },
  {
    id: 'vi-example-missing', language: 'vi', kind: 'missing',
    notes: 'Lớp làm gốm. Mười hai chỗ, thứ Ba lúc 18:30, tại nhà máy xay cũ. Mang theo tạp dề. Đã có sẵn đất sét.',
    question: 'Giáo viên tên là gì?', needs: [[NOT_FOUND.vi]], never: [],
  },
];
