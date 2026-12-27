import type { Language } from '../../page/dates.ts';

/** What the question before a key is removed says about it. */
export type KeyRemoval = {
  /** The name of the service. */
  service: string;
  /** The name the person gave it, or empty for the first key. */
  label: string;
  /** It is the one that is used now. */
  isUsed: boolean;
};

const en = {
  title: (service: string) => `Remove this ${service} key?`,
  name: (label: string) => `Name: “${label}”`,
  first: 'Name: Default',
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
  first: 'Tên: Mặc định',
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
  { service, label, isUsed }: KeyRemoval,
  language: Language
) {
  const t = language === 'vi' ? vi : en;
  const lines = [label ? t.name(label) : t.first, '', t.scope, t.gone];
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
