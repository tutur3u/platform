import type { Language } from '../../page/dates.ts';
import { freeName } from '../../shared/ai-models.ts';

/** What the question before a Val key is deleted says about it. */
export type ValRemoval = {
  /** The name the person gave it, or empty if it has none. */
  label: string;
  /** The names of all keys. One without a name has a number. */
  others: readonly string[];
  /** It is the one that is used now. */
  isUsed: boolean;
};

const en = {
  cancel: 'Cancel',
  remove: 'Delete key',
  title: 'Delete your Val key from this Mac?',
  name: (name: string) => `Name: “${name}”`,
  numbered: (n: number) => `Key ${n}`,
  gone: 'You can’t undo this.',
  used: 'RMIT Val then can’t be used until you choose or add another key.',
  service: 'This does not cancel the key at RMIT.',
};
const vi: typeof en = {
  cancel: 'Hủy',
  remove: 'Xóa khóa',
  title: 'Xóa khóa Val khỏi máy Mac này?',
  name: (name) => `Tên: “${name}”`,
  numbered: (n) => `Khóa ${n}`,
  gone: 'Bạn không thể hoàn tác.',
  used: 'Khi đó chưa dùng được RMIT Val cho đến khi bạn chọn hoặc thêm khóa khác.',
  service: 'Thao tác này không hủy khóa tại RMIT.',
};

export function valRemovalQuestion(
  { label, others, isUsed }: ValRemoval,
  language: Language
) {
  const t = language === 'vi' ? vi : en;
  const lines = [t.name(label || freeName(others, t.numbered)), '', t.gone];
  if (isUsed) lines.push(t.used);
  lines.push(t.service);
  return {
    type: 'question' as const,
    message: t.title,
    detail: lines.join('\n'),
    buttons: [t.cancel, t.remove],
    // Return says no, so that a key pressed by habit agrees to nothing.
    defaultId: 0,
    cancelId: 0,
  };
}
