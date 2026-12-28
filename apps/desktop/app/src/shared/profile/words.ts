import type { AppLanguage } from '../apps/words.ts';

const en = {
  account: 'Your account',
  workspace: 'Choose a workspace',
  publicProfile: 'Public profile',
  settings: 'Settings',
  news: 'What’s new',
  sidebar: 'Sidebar',
  open: 'Open',
  folded: 'Folded',
  theme: 'Light or dark',
  system: 'Automatic',
  light: 'Light',
  dark: 'Dark',
  notifications: 'Notifications',
  plan: 'Plan and upgrade',
  accounts: 'Manage accounts',
  signOut: 'Sign out',
  unread: '{n} unread',
};
const vi: typeof en = {
  account: 'Tài khoản của bạn',
  workspace: 'Chọn không gian làm việc',
  publicProfile: 'Hồ sơ công khai',
  settings: 'Cài đặt',
  news: 'Có gì mới',
  sidebar: 'Thanh bên',
  open: 'Mở rộng',
  folded: 'Thu gọn',
  theme: 'Sáng hoặc tối',
  system: 'Tự động',
  light: 'Sáng',
  dark: 'Tối',
  notifications: 'Thông báo',
  plan: 'Gói và nâng cấp',
  accounts: 'Quản lý tài khoản',
  signOut: 'Đăng xuất',
  unread: '{n} chưa đọc',
};
export const profileWords = (language: AppLanguage) =>
  language === 'vi' ? vi : en;

/** Nobody needs the exact number of a very full list. Nothing for none. */
export const unreadText = (unread: number | null): string =>
  !unread || unread < 0 ? '' : unread > 99 ? '99+' : String(unread);

const letters = new Intl.Segmenter();
const firstLetter = (word = '') =>
  letters.segment(word)[Symbol.iterator]().next().value?.segment ?? '';

/** The first letters of the first and the last word. */
export function initialsOf(name: string): string {
  const words = name.normalize('NFC').trim().split(/\s+/u);
  const both = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  return both.map(firstLetter).join('').toLocaleUpperCase('vi');
}
