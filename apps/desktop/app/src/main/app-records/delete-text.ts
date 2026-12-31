import type { RecordApp } from '../../shared/app-records/changes.ts';
import { type AppLanguage, appName } from '../../shared/apps/words.ts';
import type { Counted } from './records.ts';

const TEXT = {
  en: {
    title: (app: string) => `Delete everything in ${app} on this Mac?`,
    known: (entries: string, trash: string) =>
      `Entries: ${entries}. In the trash: ${trash}.`,
    unknown: 'Tuturuuu cannot open them now, so it cannot say how many.',
    text: (app: string) =>
      `This deletes all entries of ${app}, its files, its trash and all copies of them that Tuturuuu made on this Mac. Your planner and other apps stay as they are. You can’t undo this.`,
    yes: (app: string) => `Delete ${app}`,
    empty: (app: string) => `Empty the trash of ${app}?`,
    inTrash: (count: string) => `Entries in the trash: ${count}.`,
    emptyText:
      'You can’t undo this. An entry that other entries still need stays. Copies that Tuturuuu made earlier on this Mac may still contain these entries.',
    files:
      'The contents of the files stay on this Mac, encrypted, until you delete everything in Drive.',
    emptyYes: 'Empty the trash',
    cancel: 'Cancel',
  },
  vi: {
    title: (app: string) => `Xóa mọi thứ trong ${app} trên máy Mac này?`,
    known: (entries: string, trash: string) =>
      `Số mục: ${entries}. Trong thùng rác: ${trash}.`,
    unknown: 'Hiện Tuturuuu không mở được nên không biết có bao nhiêu mục.',
    text: (app: string) =>
      `Thao tác này xóa mọi mục của ${app}, các tệp, thùng rác và mọi bản sao do Tuturuuu tạo trên máy Mac này. Sổ kế hoạch và các ứng dụng khác vẫn giữ nguyên. Bạn không thể hoàn tác.`,
    yes: (app: string) => `Xóa ${app}`,
    empty: (app: string) => `Dọn sạch thùng rác của ${app}?`,
    inTrash: (count: string) => `Số mục trong thùng rác: ${count}.`,
    emptyText:
      'Bạn không thể hoàn tác. Mục mà các mục khác vẫn cần sẽ được giữ lại. Các bản sao mà Tuturuuu đã tạo trước đó trên máy Mac này có thể vẫn chứa những mục này.',
    files:
      'Nội dung của các tệp vẫn được giữ ở dạng mã hóa trên máy Mac này cho đến khi bạn xóa mọi thứ trong Tệp.',
    emptyYes: 'Dọn sạch thùng rác',
    cancel: 'Hủy',
  },
};

/** The words of the question. The first button is the one that is chosen. */
export function deleteQuestion(
  app: RecordApp,
  count: Counted,
  language: AppLanguage
) {
  const t = TEXT[language];
  const name = appName(app, language);
  const number = new Intl.NumberFormat(language).format;
  const how =
    count.is === 'known'
      ? t.known(number(count.entries), number(count.trash))
      : t.unknown;
  return {
    type: 'warning' as const,
    message: t.title(name),
    detail: `${how}\n\n${t.text(name)}`,
    buttons: [t.cancel, t.yes(name)],
    ...{ defaultId: 0, cancelId: 0 },
  };
}

/** The same for the trash alone, of the place that is open. */
export function emptyQuestion(
  app: RecordApp,
  count: number,
  language: AppLanguage
) {
  const t = TEXT[language];
  const how = t.inTrash(new Intl.NumberFormat(language).format(count));
  return {
    type: 'warning' as const,
    message: t.empty(appName(app, language)),
    detail: `${how}\n\n${t.emptyText}${app === 'drive' ? ` ${t.files}` : ''}`,
    buttons: [t.cancel, t.emptyYes],
    ...{ defaultId: 0, cancelId: 0 },
  };
}
