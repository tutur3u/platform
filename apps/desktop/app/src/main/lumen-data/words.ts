import type { Language } from '../../page/dates.ts';
import type { Question } from './work.ts';

const en = {
  cancel: 'Cancel',
  exportTitle: (project: string) => `Export “${project}”?`,
  exportBody:
    'The file holds the texts of this project’s records, and anyone who has the file can read them. Keep it somewhere safe.\n\nChats, history and the original files you added aren’t in it. Keys saved in Tuturuuu and your sign-in aren’t either. Text in a record that looks like a key is hidden.',
  exportYes: 'Choose Where to Save',
  backupTitle: 'Make a backup?',
  backupYes: 'Make Backup',
  keeps: 'Tuturuuu keeps only the five newest backups of a project.',
  oldest: (day: string, time: string) =>
    `The oldest one now is from ${day} at ${time}.`,
  room: 'If other backups are made at the same moment and there are more than five, making this one permanently deletes the oldest.',
  oldestTitle: 'Delete the oldest backup to make room?',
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
  backupTitle: 'Tạo bản sao lưu?',
  backupYes: 'Tạo bản sao lưu',
  keeps: 'Tuturuuu chỉ giữ năm bản sao lưu mới nhất của mỗi dự án.',
  oldest: (day, time) =>
    `Bản cũ nhất hiện nay được tạo lúc ${time} ngày ${day}.`,
  room: 'Nếu có bản sao lưu khác được tạo cùng lúc và tổng số vượt quá năm, việc tạo bản này sẽ xóa vĩnh viễn những bản cũ nhất.',
  oldestTitle: 'Xóa bản sao lưu cũ nhất để lấy chỗ?',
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
    message: goes > 0 ? t.oldestTitle : t.backupTitle,
    detail: [...said, t.noUndo].join(' '),
    buttons: [t.backupYes, t.cancel],
  };
}

/** The day on this computer, because the person looks for it by that. */
export function exportName(project: string, at: Date): string {
  const two = (part: number) => String(part).padStart(2, '0');
  return `${project} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
