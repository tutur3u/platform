import type { Language } from '../../page/dates.ts';
import { freeName } from '../../shared/ai-models.ts';

/** What the question before a key is removed says about it. */
export type KeyRemoval = {
  /** The name of the service. */
  service: string;
  /** The name the person gave it, or empty if it has none. */
  label: string;
  /** The names of all keys of the service. One without a name has a number. */
  others: readonly string[];
  /** It is the one that is used now. */
  isUsed: boolean;
};

const en = {
  title: (service: string) => `Remove this ${service} key?`,
  name: (label: string) => `Name: “${label}”`,
  numbered: (n: number) => `Key ${n}`,
  scope: 'Removing this key affects every Lumen project that uses it.',
  gone: 'It is deleted from the keychain of this Mac. You can’t undo this.',
  used: (service: string) =>
    `${service} then can’t be used until you choose or add another key.`,
  service: 'The key stays valid at the service. You can only cancel it there.',
  yes: 'Remove',
  no: 'Cancel',
};
const vi: typeof en = {
  title: (service) => `Gỡ khóa ${service} này?`,
  name: (label) => `Tên: “${label}”`,
  numbered: (n) => `Khóa ${n}`,
  scope: 'Việc gỡ khóa này ảnh hưởng đến mọi dự án Lumen dùng khóa đó.',
  gone: 'Khóa bị xóa khỏi chuỗi khóa của máy Mac này. Bạn không thể hoàn tác.',
  used: (service) =>
    `Khi đó chưa dùng được ${service} cho đến khi bạn chọn hoặc thêm khóa khác.`,
  service:
    'Khóa vẫn còn hiệu lực ở dịch vụ đó. Bạn chỉ có thể hủy khóa tại đó.',
  yes: 'Gỡ',
  no: 'Hủy',
};

export function removalQuestion(
  { service, label, others, isUsed }: KeyRemoval,
  language: Language
) {
  const t = language === 'vi' ? vi : en;
  const name = label || freeName(others, t.numbered);
  const lines = [t.name(name), '', t.scope, t.gone];
  if (isUsed) lines.push(t.used(service));
  lines.push(t.service);
  return {
    type: 'question' as const,
    message: t.title(service),
    detail: lines.join('\n'),
    buttons: [t.yes, t.no],
    // Return says no, so that a key pressed by habit agrees to nothing.
    defaultId: 1,
    cancelId: 1,
  };
}
