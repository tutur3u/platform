import type { Language } from '../../page/dates.ts';
import type { Question } from './work.ts';

const en = {
  cancel: 'Cancel',
  exportTitle: (project: string) => `Export “${project}”?`,
  exportBody:
    'The file holds the texts of this project’s records, and anyone who has the file can read them. Keep it somewhere safe.\n\nChats, history and the original files you added aren’t in it. Keys saved in Tuturuuu and your sign-in aren’t either. Text in a record that looks like a key is hidden.',
  exportYes: 'Choose Where to Save',
  allTitle: (project: string) => `Export “${project}” with its files?`,
  allBody:
    'The file holds this project’s records, the original files you added, and the text Tuturuuu could read from them. Anyone who has the file can open all of it. Original files are saved exactly as they are, also those you added from Chat, so keys or private details in them aren’t hidden. In the records and the text, what looks like a key is hidden. Keep the file somewhere safe.\n\nYour chats, the history, keys saved in Tuturuuu and your sign-in aren’t in it.',
  allSize: (size: string) => `The file will be about ${size}.`,
  allNoSize: 'Tuturuuu can’t tell how large the file will be.',
  allWait:
    'A large project takes a while. Leave Settings open until it’s done.',
  backupTitle: (project: string) => `Make a backup of “${project}”?`,
  backupYes: 'Make Backup',
  keeps: 'Tuturuuu keeps only the five newest backups of a project.',
  oldest: (day: string, time: string) =>
    `The oldest one now is from ${day} at ${time}.`,
  room: 'If other backups are made at the same moment and there are more than five, making this one permanently deletes the oldest.',
  oldestTitle: (project: string) =>
    `Delete the oldest backup of “${project}” to make room?`,
  goesOne: (day: string, time: string) =>
    `If you make another one, the backup from ${day} at ${time} is permanently deleted.`,
  goesMany: (day: string, time: string, n: number) =>
    `If you make another one, the ${n} oldest backups are permanently deleted, up to the one from ${day} at ${time}.`,
  goesMore:
    'If other backups are made at the same moment, more of the oldest ones can go.',
  noUndo: 'You can’t undo this.',
};
const vi: typeof en = {
  cancel: 'Hủy',
  exportTitle: (project) => `Xuất “${project}”?`,
  exportBody:
    'Tệp chứa nội dung các bản ghi của dự án này, và ai có tệp đều đọc được. Hãy cất tệp ở nơi an toàn.\n\nTệp không có các cuộc trò chuyện, lịch sử và tệp gốc bạn đã thêm. Khóa đã lưu trong Tuturuuu và thông tin đăng nhập cũng không có trong đó. Đoạn chữ trông giống khóa trong bản ghi sẽ được ẩn đi.',
  exportYes: 'Chọn nơi lưu',
  allTitle: (project) => `Xuất “${project}” kèm các tệp?`,
  allBody:
    'Tệp chứa các bản ghi của dự án này, các tệp gốc bạn đã thêm và phần chữ mà Tuturuuu đọc được từ các tệp đó. Ai có tệp đều mở được tất cả. Tệp gốc được lưu nguyên vẹn, kể cả tệp bạn đã thêm từ Trò chuyện, nên khóa hoặc thông tin riêng tư trong đó không được ẩn đi. Trong các bản ghi và phần chữ, những gì trông giống khóa sẽ được ẩn. Hãy cất tệp ở nơi an toàn.\n\nTệp không có các cuộc trò chuyện, lịch sử, khóa đã lưu trong Tuturuuu và thông tin đăng nhập của bạn.',
  allSize: (size) => `Tệp sẽ có dung lượng khoảng ${size}.`,
  allNoSize: 'Tuturuuu không xác định được tệp sẽ lớn bao nhiêu.',
  allWait:
    'Dự án lớn sẽ mất một lúc. Hãy để cửa sổ Cài đặt mở cho đến khi xong.',
  backupTitle: (project) => `Tạo bản sao lưu của “${project}”?`,
  backupYes: 'Tạo bản sao lưu',
  keeps: 'Tuturuuu chỉ giữ năm bản sao lưu mới nhất của mỗi dự án.',
  oldest: (day, time) =>
    `Bản cũ nhất hiện nay được tạo lúc ${time} ngày ${day}.`,
  room: 'Nếu có bản sao lưu khác được tạo cùng lúc và tổng số vượt quá năm, việc tạo bản này sẽ xóa vĩnh viễn những bản cũ nhất.',
  oldestTitle: (project) =>
    `Xóa bản sao lưu cũ nhất của “${project}” để lấy chỗ?`,
  goesOne: (day, time) =>
    `Nếu bạn tạo thêm, bản sao lưu lúc ${time} ngày ${day} sẽ bị xóa vĩnh viễn.`,
  goesMany: (day, time, n) =>
    `Nếu bạn tạo thêm, ${n} bản sao lưu cũ nhất sẽ bị xóa vĩnh viễn, tính đến bản lúc ${time} ngày ${day}.`,
  goesMore:
    'Nếu có bản sao lưu khác được tạo cùng lúc, có thể thêm những bản cũ nhất khác cũng bị xóa.',
  noUndo: 'Bạn không thể hoàn tác.',
};
const wordsIn = (language: Language) => (language === 'vi' ? vi : en);

export function mayExport(language: Language, project: string): Question {
  const t = wordsIn(language);
  return {
    message: t.exportTitle(project),
    detail: t.exportBody,
    buttons: [t.exportYes, t.cancel],
  };
}

/** In the units that Finder uses. */
function sizeWords(language: Language, bytes: number): string {
  const [unit, one] =
    bytes >= 1e9 ? (['gigabyte', 1e9] as const) : (['megabyte', 1e6] as const);
  const style = { style: 'unit', unit, maximumFractionDigits: 1 } as const;
  // Never nothing, also for a project that is nearly empty.
  return new Intl.NumberFormat(language, style).format(
    Math.max(bytes / one, 0.1)
  );
}

/** `size` is what the engine counted, or null if it couldn’t. */
export function mayExportAll(
  language: Language,
  project: string,
  size: number | null
): Question {
  const t = wordsIn(language);
  const large =
    size === null ? t.allNoSize : t.allSize(sizeWords(language, size));
  return {
    message: t.allTitle(project),
    detail: `${t.allBody}\n\n${large} ${t.allWait}`,
    buttons: [t.exportYes, t.cancel],
  };
}

function momentOf(language: Language, at: number): [string, string] {
  const part = (style: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language, style).format(at);
  return [part({ dateStyle: 'long' }), part({ timeStyle: 'short' })];
}

/**
 * Said before every backup, because the engine deletes by its own list and
 * another one can come at any moment. `there` are the times of the backups now,
 * the oldest first, and `goes` how many of them this one surely deletes.
 */
export function mayBackUp(
  language: Language,
  project: string,
  there: number[],
  goes: number
): Question {
  const t = wordsIn(language);
  const said = [t.keeps];
  if (goes > 0) {
    const [day, time] = momentOf(language, there[goes - 1] as number);
    said.push(goes > 1 ? t.goesMany(day, time, goes) : t.goesOne(day, time));
    said.push(t.goesMore);
  } else {
    if (there.length > 0)
      said.push(t.oldest(...momentOf(language, there[0] as number)));
    said.push(t.room);
  }
  return {
    message: (goes > 0 ? t.oldestTitle : t.backupTitle)(project),
    detail: [...said, t.noUndo].join(' '),
    buttons: [t.backupYes, t.cancel],
  };
}

/** The day on this computer, because the person looks for it by that. */
export function exportName(project: string, at: Date): string {
  const two = (part: number) => String(part).padStart(2, '0');
  return `${project} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
