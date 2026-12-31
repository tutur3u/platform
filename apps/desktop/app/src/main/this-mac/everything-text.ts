import { type AppLanguage, appName } from '../../shared/apps/words.ts';
import type { Count, Kept, Line, PartId } from './everything.ts';

const TEXT = {
  en: {
    menu: 'Delete all entries on this Mac',
    planners: 'Planners',
    known: (name: string, entries: string, trash: string) =>
      `${name}: ${entries}, in the trash: ${trash}`,
    noTrash: (name: string, entries: string) => `${name}: ${entries}`,
    none: (name: string) => `${name}: no entries`,
    unknown: (name: string) => `${name}: number not known now`,
    habits:
      'Habits also includes the ones you keep on this Mac while signed in. They aren’t saved in your account.',
    title: 'Delete all entries of all apps on this Mac?',
    intro:
      'This deletes everything in the apps below, also what is in their trash, and all copies of it that Tuturuuu made on this Mac:',
    stays:
      'These stay: your chats with Mira, your settings and Home layout, files you saved or exported yourself, Time Machine backups, and everything in your Tuturuuu account.',
    again: 'Something was added since. Look at the numbers again.',
    sure: 'Really delete all of it?',
    sureText: 'You can’t undo this.',
    cancel: 'Cancel',
    next: 'Continue',
    yes: 'Delete all entries',
    nothing: 'There are no entries on this Mac',
    leftText:
      'Copies or other files from earlier entries may still be here. You can delete those too.',
    leftYes: 'Delete leftover files',
    leftDone: 'Leftover files are deleted',
    done: 'All entries on this Mac are deleted',
    partly: 'Not everything is deleted',
    left: (names: string) =>
      `These aren’t completely deleted yet: ${names}. Tuturuuu finishes this by itself, the next time it starts or you open them.`,
    kept: (lines: string) =>
      `These couldn’t be deleted, or not completely. This is what is there now:\n${lines}\nRestart Tuturuuu and try again.`,
  },
  vi: {
    menu: 'Xóa mọi mục trên máy Mac này',
    planners: 'Sổ kế hoạch',
    known: (name: string, entries: string, trash: string) =>
      `${name}: ${entries}, trong thùng rác: ${trash}`,
    noTrash: (name: string, entries: string) => `${name}: ${entries}`,
    none: (name: string) => `${name}: không có mục nào`,
    unknown: (name: string) => `${name}: hiện chưa biết số mục`,
    habits:
      'Thói quen gồm cả những thói quen bạn lưu trên máy Mac này khi đã đăng nhập. Chúng không được lưu trong tài khoản của bạn.',
    title: 'Xóa mọi mục của mọi ứng dụng trên máy Mac này?',
    intro:
      'Thao tác này xóa mọi thứ trong các ứng dụng dưới đây, kể cả trong thùng rác, cùng mọi bản sao do Tuturuuu tạo trên máy Mac này:',
    stays:
      'Những thứ sau được giữ lại: các cuộc trò chuyện với Mira, phần cài đặt và cách sắp xếp Trang chủ, các tệp bạn tự lưu hoặc xuất ra, bản sao lưu Time Machine và mọi thứ trong tài khoản Tuturuuu của bạn.',
    again: 'Vừa có thêm mục mới. Hãy xem lại các con số.',
    sure: 'Bạn chắc chắn muốn xóa tất cả?',
    sureText: 'Bạn không thể hoàn tác.',
    cancel: 'Hủy',
    next: 'Tiếp tục',
    yes: 'Xóa mọi mục',
    nothing: 'Không có mục nào trên máy Mac này',
    leftText:
      'Có thể vẫn còn bản sao hoặc tệp khác của các mục trước đây. Bạn cũng có thể xóa chúng.',
    leftYes: 'Xóa các tệp còn sót lại',
    leftDone: 'Đã xóa các tệp còn sót lại',
    done: 'Đã xóa mọi mục trên máy Mac này',
    partly: 'Chưa xóa hết',
    left: (names: string) =>
      `Các phần sau chưa được xóa hết: ${names}. Tuturuuu sẽ tự xóa nốt vào lần khởi động tiếp theo hoặc khi bạn mở chúng.`,
    kept: (lines: string) =>
      `Các phần sau chưa xóa được hoặc chưa xóa hết. Hiện vẫn còn:\n${lines}\nHãy khởi động lại Tuturuuu rồi thử lại.`,
  },
};

const nameOf = (id: PartId, language: AppLanguage) =>
  id === 'planners' ? TEXT[language].planners : appName(id, language);

/** What the boxes say. The first button of each question is the safe one. */
export function everythingWords(language: AppLanguage) {
  const t = TEXT[language];
  const number = new Intl.NumberFormat(language).format;
  const names = (ids: readonly PartId[]) =>
    new Intl.ListFormat(language).format(ids.map((id) => nameOf(id, language)));
  const line = ({ id, count }: Kept) => {
    const name = nameOf(id, language);
    if (count.is === 'nothing') return t.none(name);
    if (count.is === 'unknown') return t.unknown(name);
    const entries = number(count.entries);
    return count.trash === undefined
      ? t.noTrash(name, entries)
      : t.known(name, entries, number(count.trash));
  };
  return {
    menu: t.menu,
    leftovers: { title: t.nothing, detail: t.leftText, yes: t.leftYes },
    question: (lines: readonly Line[], isAgain: boolean) => ({
      title: t.title,
      detail: [
        ...(isAgain ? [t.again] : []),
        `${t.intro}\n${lines.map(line).join('\n')}`,
        ...(lines.some(({ id }) => id === 'habits') ? [t.habits] : []),
        t.stays,
      ].join('\n\n'),
      yes: t.next,
    }),
    sure: { title: t.sure, detail: t.sureText, yes: t.yes },
    /** What the person reads at the end. */
    end: (
      left: readonly PartId[],
      kept: readonly Kept[],
      hadEntries: boolean
    ) => ({
      title:
        left.length + kept.length > 0
          ? t.partly
          : hadEntries
            ? t.done
            : t.leftDone,
      detail: [
        ...(kept.length > 0 ? [t.kept(kept.map(line).join('\n'))] : []),
        ...(left.length > 0 ? [t.left(names(left))] : []),
      ].join('\n\n'),
    }),
  };
}
