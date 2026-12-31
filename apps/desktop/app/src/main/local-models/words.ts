import type { Language } from '../../page/dates.ts';

/** What the question before a model is deleted says about it. */
export type Deletion = {
  name: string;
  /** Its exact name in the service. */
  model: string;
  service: string;
  sizeBytes: number | undefined;
  /** It is chosen for something in Settings. */
  isUsed: boolean;
};
/** Models that aren't on this Mac, by the name of their service. */
export type Yes = {
  models: { model: string; service: string }[];
  /** At most so many requests in a day. */
  daily: number;
};

const en = {
  delete: (name: string) => `Delete “${name}”?`,
  noSize: 'size unknown',
  frees: (service: string) =>
    `Its files are deleted from this Mac, also for ${service} and every other app that uses it. To have it again, you download it again.`,
  used: 'It is chosen in Settings. Choose another model there afterwards.',
  yesDelete: 'Delete',
  allow: 'Let Lumen work with this model by itself?',
  allowMany: 'Let Lumen work with these models by itself?',
  sends: (daily: number) =>
    `Lumen then sends texts from your library there without asking each time, at most ${daily} times a day. The service may charge for it.`,
  yesAllow: 'Allow',
  no: 'Cancel',
};
const vi: typeof en = {
  delete: (name) => `Xóa “${name}”?`,
  noSize: 'không rõ dung lượng',
  frees: (service) =>
    `Các tệp của mô hình sẽ bị xóa khỏi máy Mac này, kể cả với ${service} và mọi ứng dụng khác đang dùng. Muốn dùng lại, bạn phải tải lại.`,
  used: 'Mô hình này đang được chọn trong Cài đặt. Sau đó hãy chọn mô hình khác.',
  yesDelete: 'Xóa',
  allow: 'Cho Lumen tự làm việc với mô hình này?',
  allowMany: 'Cho Lumen tự làm việc với các mô hình này?',
  sends: (daily) =>
    `Khi đó Lumen gửi nội dung trong thư viện của bạn đến đó mà không hỏi từng lần, tối đa ${daily} lần mỗi ngày. Dịch vụ có thể tính phí.`,
  yesAllow: 'Cho phép',
  no: 'Hủy',
};

const sizeOf = (bytes: number | undefined, language: Language) =>
  bytes
    ? new Intl.NumberFormat(language, {
        ...{ style: 'unit', unit: 'gigabyte', unitDisplay: 'short' },
        maximumFractionDigits: 1,
      } as const).format(bytes / 1e9)
    : '';

const question = (
  message: string,
  lines: string[],
  yes: string,
  no: string
) => ({
  type: 'question' as const,
  message,
  detail: lines.join('\n'),
  buttons: [yes, no],
  // Return says no, so that a key pressed by habit agrees to nothing.
  defaultId: 1,
  cancelId: 1,
});

export function deleteQuestion(
  { name, model, service, sizeBytes, isUsed }: Deletion,
  language: Language
) {
  const t = language === 'vi' ? vi : en;
  const size = sizeOf(sizeBytes, language) || t.noSize;
  const lines = [`${service} · ${model} · ${size}`, '', t.frees(service)];
  if (isUsed) lines.push(t.used);
  return question(t.delete(name), lines, t.yesDelete, t.no);
}

export function yesQuestion({ models, daily }: Yes, language: Language) {
  const t = language === 'vi' ? vi : en;
  const lines = [
    ...models.map(({ model, service }) => `${service} · ${model}`),
    '',
    t.sends(daily),
  ];
  const title = models.length > 1 ? t.allowMany : t.allow;
  return question(title, lines, t.yesAllow, t.no);
}
