import type { Language } from '../../../i18n';

/** What visitors read around the booths, word for word as in `apps/worlds/messages`. Only `found` is new here, for screen readers. */
const en = {
  title: 'EduFest hall',
  booth: 'Booth {number}',
  found: 'Booth {number}, matches the search',
  booths: 'Booths',
  stage: 'Stage',
  entrance: 'Entrance',
  map: 'Hall floor plan',
  search: 'Search booths',
  searchHint: 'Booth number, e.g. 23',
  matches: '{count} of {total} booths match',
  noMatch: 'No booth matches that search.',
  close: 'Close',
  school: 'School',
  presenter: 'Presenter',
  province: 'Province',
  level: 'Level',
  position: 'Position',
  positionValue: '{x} m across, {z} m deep',
  size: 'Footprint',
  sizeValue: '{width} × {depth} m',
  area: 'Area',
  areaValue: '{area} m²',
  heading: 'Heading',
  elevation: 'Elevation',
  source: 'Open in the showcase',
  poster: 'Open poster',
  narration: 'Listen in Vietnamese',
};
export type Word = keyof typeof en;

const vi: Record<Word, string> = {
  title: 'Hội trường EduFest',
  booth: 'Gian {number}',
  found: 'Gian {number}, phù hợp với tìm kiếm',
  booths: 'Các gian',
  stage: 'Sân khấu',
  entrance: 'Lối vào',
  map: 'Sơ đồ hội trường',
  search: 'Tìm gian',
  searchHint: 'Số gian, ví dụ 23',
  matches: '{count}/{total} gian phù hợp',
  noMatch: 'Không có gian nào phù hợp.',
  close: 'Đóng',
  school: 'Trường',
  presenter: 'Người trình bày',
  province: 'Tỉnh/thành',
  level: 'Cấp học',
  position: 'Vị trí',
  positionValue: 'Ngang {x} m, sâu {z} m',
  size: 'Kích thước',
  sizeValue: '{width} × {depth} m',
  area: 'Diện tích',
  areaValue: '{area} m²',
  heading: 'Góc quay',
  elevation: 'Độ cao',
  source: 'Mở trong trang trưng bày',
  poster: 'Xem áp phích',
  narration: 'Nghe thuyết minh',
};

const WORDS: Record<Language, Record<Word, string>> = { en, vi };
export type Say = (
  word: Word,
  values?: Record<string, string | number>
) => string;
export const wordsIn =
  (language: Language): Say =>
  (word, values = {}) =>
    WORDS[language][word].replace(/\{(\w+)\}/g, (_, name) =>
      String(values[name] ?? '')
    );
