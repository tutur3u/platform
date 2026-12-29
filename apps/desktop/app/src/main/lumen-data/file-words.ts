import type { Language } from '../../page/dates.ts';
import type { NotTaken } from './read-file.ts';
import type { Question } from './work.ts';

export type Why = NotTaken | 'goes' | 'old' | 'locked' | 'heavy';
/** Who outside of this computer gets text of new files besides Chat. */
export type Receiver = {
  label: string;
  /** `linked`: a program on this computer that can pass it on. */
  place: 'linked' | 'network' | 'cloud';
};
/** What became of the files that were chosen. */
export type Outcome = {
  added: number;
  already: number;
  /** Only the beginning of their text was kept. */
  cut: string[];
  /** Kept, but no text could be read in them. */
  noText: string[];
  refused: { name: string; why: Why }[];
};

/** So that a box never grows past the screen. */
const SHOWN = 8;

const en = {
  cancel: 'Cancel',
  add: 'Add',
  title: (n: number, project: string) =>
    n === 1
      ? `Add this file to “${project}”?`
      : `Add ${n} files to “${project}”?`,
  copy: 'Tuturuuu keeps a copy in this project and reads its text on this Mac. The files themselves stay as they are.',
  stays: 'Their text stays on this Mac for now.',
  local:
    'An AI model on this Mac can read it if this project uses one for search or in the background.',
  chat: 'When you ask something in Chat, the model you use there can get text from them.',
  goes: (names: string) =>
    `Text from them can also go to ${names}, because this project uses it for search or in the background.`,
  place: {
    linked: 'through a program on this Mac',
    network: 'in your network',
    cloud: 'online',
  } satisfies Record<Receiver['place'], string>,
  outcome: (n: number) =>
    n === 0
      ? 'No file was added'
      : n === 1
        ? '1 file was added'
        : `${n} files were added`,
  already: (n: number) =>
    n === 1 ? '1 file was there already.' : `${n} files were there already.`,
  refused: 'Not added:',
  cut: 'Only the beginning of the text can be searched:',
  noText: 'Added, but no text could be read:',
  more: (n: number) => `and ${n} more`,
  why: {
    kind: 'this kind of file can’t be added',
    mixed: 'its content doesn’t match its name',
    goes: 'who gets text from this project has just changed',
    own: 'it belongs to Tuturuuu itself',
    empty: 'it’s empty',
    too_large: 'it’s larger than 20 MB',
    old: 'save it in a newer format first',
    locked: 'it’s locked with a password',
    heavy: 'it’s too large to read',
    failed: 'it couldn’t be read',
  } satisfies Record<Why, string>,
};
const vi: typeof en = {
  cancel: 'Hủy',
  add: 'Thêm',
  title: (n, project) =>
    n === 1
      ? `Thêm tệp này vào “${project}”?`
      : `Thêm ${n} tệp vào “${project}”?`,
  copy: 'Tuturuuu giữ một bản sao trong dự án này và đọc nội dung ngay trên máy Mac này. Các tệp gốc vẫn giữ nguyên.',
  stays: 'Hiện tại nội dung của chúng chỉ nằm trên máy Mac này.',
  local:
    'Mô hình AI chạy trên máy này có thể đọc nội dung đó nếu dự án dùng mô hình để tìm kiếm hoặc chạy nền.',
  chat: 'Khi bạn hỏi trong Trò chuyện, mô hình bạn dùng ở đó có thể nhận nội dung từ chúng.',
  goes: (names) =>
    `Nội dung của chúng cũng có thể được gửi đến ${names}, vì dự án này dùng dịch vụ đó để tìm kiếm hoặc chạy nền.`,
  place: {
    linked: 'qua một chương trình trên máy này',
    network: 'trong mạng của bạn',
    cloud: 'trực tuyến',
  },
  outcome: (n) => (n === 0 ? 'Chưa thêm tệp nào' : `Đã thêm ${n} tệp`),
  already: (n) => `${n} tệp đã có sẵn.`,
  refused: 'Chưa thêm:',
  cut: 'Chỉ tìm được trong phần đầu của nội dung:',
  noText: 'Đã thêm nhưng không đọc được chữ nào:',
  more: (n) => `và ${n} tệp khác`,
  why: {
    kind: 'không thêm được loại tệp này',
    mixed: 'nội dung không khớp với tên tệp',
    goes: 'nơi nhận nội dung từ dự án này vừa thay đổi',
    own: 'tệp thuộc về chính Tuturuuu',
    empty: 'tệp trống',
    too_large: 'tệp lớn hơn 20 MB',
    old: 'hãy lưu sang định dạng mới hơn trước',
    locked: 'tệp bị khóa bằng mật khẩu',
    heavy: 'tệp quá lớn để đọc',
    failed: 'không đọc được tệp',
  },
};
const wordsIn = (language: Language) => (language === 'vi' ? vi : en);

export function mayAddFiles(
  language: Language,
  project: string,
  count: number,
  receivers: Receiver[]
): Question {
  const t = wordsIn(language);
  const names = new Intl.ListFormat(language).format(
    receivers.map(({ label, place }) => `${label} (${t.place[place]})`)
  );
  const now = receivers.length > 0 ? t.goes(names) : t.stays;
  return {
    message: t.title(count, project),
    detail: [t.copy, `${now} ${t.local}`, t.chat].join('\n\n'),
    buttons: [t.add, t.cancel],
  };
}

/** Null when every file was simply added. Then the page says so. */
export function outcomeWords(
  language: Language,
  { added, already, cut, noText, refused }: Outcome
): { message: string; detail: string } | null {
  if (already + cut.length + noText.length + refused.length === 0) return null;
  const t = wordsIn(language);
  const listed = (title: string, lines: string[]) => {
    const shown = lines.slice(0, SHOWN).map((line) => `• ${line}`);
    if (lines.length > SHOWN) shown.push(t.more(lines.length - SHOWN));
    return lines.length > 0 ? [[title, ...shown].join('\n')] : [];
  };
  return {
    message: t.outcome(added),
    detail: [
      ...(already > 0 ? [t.already(already)] : []),
      ...listed(
        t.refused,
        refused.map(({ name, why }) => `${short(name)}: ${t.why[why]}`)
      ),
      ...listed(t.noText, noText.map(short)),
      ...listed(t.cut, cut.map(short)),
    ].join('\n\n'),
  };
}

const short = (name: string) =>
  name.length > 60 ? `${name.slice(0, 40)}…${name.slice(-15)}` : name;
