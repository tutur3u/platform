import { appLocale } from '../language.ts';
import { languageOf } from '../strings.ts';

const en = {
  title: 'Tuturuuu is locked',
  touchId: 'Unlock with Touch ID',
  orPassword: 'You can also use your Mac password.',
  password: 'Unlock with your Mac password',
  failed: 'It’s still locked. Please try again.',
  noPassword:
    'If your Mac account has no password, set one in System Settings first.',
  /** After "Tuturuuu is trying to", in the box of macOS. */
  reasons: {
    open: 'unlock the app',
    on: 'turn on App Lock',
    off: 'turn off App Lock',
  },
  later: {
    1: 'lock only after 1 minute',
    5: 'lock only after 5 minutes',
    15: 'lock only after 15 minutes',
    60: 'lock only after 1 hour',
  } as Record<number, string>,
  first: 'Unlock Tuturuuu first',
  firstText:
    'Something may not be saved yet, so Tuturuuu stays open until you unlock it.',
  unlock: 'Unlock…',
  now: 'Lock Now',
  lock: 'App Lock',
  on: 'Lock Tuturuuu',
  times: {
    0: 'When Another App Is in Front',
    1: 'After 1 Minute',
    5: 'After 5 Minutes',
    15: 'After 15 Minutes',
    60: 'After 1 Hour',
  } as Record<number, string>,
  offer: 'Lock Tuturuuu when you’re away?',
  offerText:
    'It then opens with Touch ID or your Mac password: when it starts, after your Mac slept or was locked, and when you’ve been away for 5 minutes.\n\nWhile a question such as “Leave without saving?” is open, the app might not lock. A window for choosing a file stays in sight even after it locks.\n\nThis locks the app, not the files on this Mac. You can change it in the menu “Tuturuuu” under “App Lock”.',
  yes: 'Lock Tuturuuu',
  no: 'Not Now',
  cancel: 'Cancel',
  notProven: 'Nothing was changed',
  notProvenText:
    'macOS didn’t confirm that it’s you. App Lock needs Touch ID or a password on your Mac account.',
  notSaved: 'The setting couldn’t be saved',
  notSavedText: 'Nothing was changed. Check the free space on this Mac.',
};
export type LockText = typeof en;

const vi: LockText = {
  title: 'Tuturuuu đang khóa',
  touchId: 'Mở bằng Touch ID',
  orPassword: 'Bạn cũng có thể dùng mật khẩu máy Mac.',
  password: 'Mở bằng mật khẩu máy Mac',
  failed: 'Ứng dụng vẫn đang khóa. Hãy thử lại.',
  noPassword:
    'Nếu tài khoản máy Mac chưa có mật khẩu, hãy đặt mật khẩu trong Cài đặt hệ thống trước.',
  reasons: {
    open: 'mở khóa ứng dụng',
    on: 'bật Khóa ứng dụng',
    off: 'tắt Khóa ứng dụng',
  },
  later: {
    1: 'chỉ khóa sau 1 phút',
    5: 'chỉ khóa sau 5 phút',
    15: 'chỉ khóa sau 15 phút',
    60: 'chỉ khóa sau 1 giờ',
  },
  first: 'Hãy mở khóa Tuturuuu trước',
  firstText:
    'Có thể có nội dung chưa được lưu, nên Tuturuuu vẫn mở cho đến khi bạn mở khóa.',
  unlock: 'Mở khóa…',
  now: 'Khóa ngay',
  lock: 'Khóa ứng dụng',
  on: 'Khóa Tuturuuu',
  times: {
    0: 'Khi ứng dụng khác ở phía trước',
    1: 'Sau 1 phút',
    5: 'Sau 5 phút',
    15: 'Sau 15 phút',
    60: 'Sau 1 giờ',
  },
  offer: 'Khóa Tuturuuu khi bạn rời máy?',
  offerText:
    'Khi đó, ứng dụng mở bằng Touch ID hoặc mật khẩu máy Mac: lúc khởi động, sau khi máy ngủ hoặc bị khóa, và khi bạn rời đi 5 phút.\n\nKhi một câu hỏi như “Rời đi mà không lưu?” đang mở, ứng dụng có thể không khóa. Cửa sổ chọn tệp vẫn hiện ngay cả sau khi ứng dụng đã khóa.\n\nTính năng này khóa ứng dụng, không khóa các tệp trên máy Mac này. Bạn có thể thay đổi trong menu “Tuturuuu”, mục “Khóa ứng dụng”.',
  yes: 'Khóa Tuturuuu',
  no: 'Để sau',
  cancel: 'Hủy',
  notProven: 'Chưa có gì thay đổi',
  notProvenText:
    'macOS chưa xác nhận đó là bạn. Khóa ứng dụng cần Touch ID hoặc mật khẩu cho tài khoản máy Mac.',
  notSaved: 'Không thể lưu cài đặt',
  notSavedText: 'Chưa có gì thay đổi. Hãy kiểm tra dung lượng trống trên máy.',
};

export const lockText = (locale = appLocale()): LockText =>
  languageOf(locale) === 'vi' ? vi : en;
