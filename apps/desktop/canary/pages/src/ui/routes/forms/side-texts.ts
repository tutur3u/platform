import type { Language } from '../../i18n';

/** Localized EN/VI strings for the Forms shared sidebar and delete dialog. */
export const formsSideEn = {
  search: 'Search forms',
  noMatch: 'No matching forms',
  empty: 'No forms yet',
  today: 'Today',
  yesterday: 'Yesterday',
  earlier: 'Earlier',
  changedAt: 'Changed at {when}',
  foundOne: '1 form found',
  found: '{n} forms found',
  mostFound: 'Showing the first {n} matching forms',
  hintCap: 'Showing the {n} newest forms.',
  confirmDeleteTitle: 'Delete “{name}”?',
  confirmDeleteHint:
    'The form will be moved to the trash. You can undo right after.',
} as const;

export type FormsSideTextKey = keyof typeof formsSideEn;

export const formsSideVi: Record<FormsSideTextKey, string> = {
  search: 'Tìm biểu mẫu',
  noMatch: 'Không tìm thấy biểu mẫu phù hợp',
  empty: 'Chưa có biểu mẫu nào',
  today: 'Hôm nay',
  yesterday: 'Hôm qua',
  earlier: 'Trước đó',
  changedAt: 'Sửa lúc {when}',
  foundOne: 'Tìm thấy 1 biểu mẫu',
  found: 'Tìm thấy {n} biểu mẫu',
  mostFound: 'Hiển thị {n} biểu mẫu khớp đầu tiên',
  hintCap: 'Hiển thị {n} biểu mẫu mới nhất.',
  confirmDeleteTitle: 'Xoá “{name}”?',
  confirmDeleteHint:
    'Biểu mẫu sẽ được chuyển vào thùng rác. Bạn có thể hoàn tác ngay sau đó.',
};

const TEXTS: Record<Language, Record<FormsSideTextKey, string>> = {
  en: formsSideEn,
  vi: formsSideVi,
};

export function formsSideText(
  language: Language,
  key: FormsSideTextKey,
  values: Record<string, string | number> = {}
): string {
  return TEXTS[language][key].replace(/\{(\w+)\}/g, (_, name) =>
    String(values[name] ?? '')
  );
}
