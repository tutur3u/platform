import type { Language } from '../../page/dates.ts';

export type SpeechQuestion = { name: string; sizeBytes: number };

const en = {
  download: (name: string) => `Download “${name}” for dictation?`,
  why: 'It turns your speech into text on this Mac. What you say is not sent anywhere and no recording is kept.',
  from: 'The file comes from Hugging Face.',
  yesDownload: 'Download',
  remove: (name: string) => `Delete “${name}”?`,
  again:
    'Its file is deleted from this Mac. To have it again, you download it again.',
  yesRemove: 'Delete',
  no: 'Cancel',
  denied: 'Tuturuuu may not use the microphone',
  allow: 'Allow it in System Settings, under Privacy & Security, Microphone.',
  settings: 'Open System Settings',
};
const vi: typeof en = {
  download: (name) => `Tải “${name}” để đọc thành chữ?`,
  why: 'Mô hình này chuyển lời nói của bạn thành văn bản ngay trên máy Mac này. Lời bạn nói không được gửi đi đâu và không có bản ghi âm nào được giữ lại.',
  from: 'Tệp được tải từ Hugging Face.',
  yesDownload: 'Tải xuống',
  remove: (name) => `Xóa “${name}”?`,
  again:
    'Tệp của mô hình sẽ bị xóa khỏi máy Mac này. Muốn dùng lại, bạn phải tải lại.',
  yesRemove: 'Xóa',
  no: 'Hủy',
  denied: 'Tuturuuu chưa được phép dùng micrô',
  allow:
    'Hãy cho phép trong Cài đặt hệ thống, mục Quyền riêng tư & Bảo mật, Micrô.',
  settings: 'Mở Cài đặt hệ thống',
};

const wordsIn = (language: Language) => (language === 'vi' ? vi : en);
const sizeOf = (bytes: number, language: Language) =>
  new Intl.NumberFormat(language, {
    ...{ style: 'unit', unitDisplay: 'short', maximumFractionDigits: 1 },
    ...(bytes < 1e9
      ? { unit: 'megabyte', maximumFractionDigits: 0 }
      : { unit: 'gigabyte' }),
  } as const).format(bytes < 1e9 ? bytes / 1e6 : bytes / 1e9);

const question = (
  message: string,
  lines: string[],
  yes: string,
  no: string,
  /** Return says yes only where nothing can be lost by it. */
  isSafe: boolean
) => ({
  type: 'question' as const,
  message,
  detail: lines.join('\n'),
  buttons: [yes, no],
  defaultId: isSafe ? 0 : 1,
  cancelId: 1,
});

export function downloadQuestion(
  { name, sizeBytes }: SpeechQuestion,
  language: Language
) {
  const t = wordsIn(language);
  const lines = [sizeOf(sizeBytes, language), '', t.why, t.from];
  return question(t.download(name), lines, t.yesDownload, t.no, true);
}
export function removeQuestion(
  { name, sizeBytes }: SpeechQuestion,
  language: Language
) {
  const t = wordsIn(language);
  const lines = [sizeOf(sizeBytes, language), '', t.again];
  return question(t.remove(name), lines, t.yesRemove, t.no, false);
}
export function deniedQuestion(language: Language) {
  const t = wordsIn(language);
  return question(t.denied, [t.allow], t.settings, t.no, true);
}
