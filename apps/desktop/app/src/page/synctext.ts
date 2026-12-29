import type { Language } from './dates.ts';

const en = {
  label: 'Sync',
  test: 'Test: simulated server, invented tasks',
  place: 'Where these tasks are kept',
  thisMac: 'Only on this Mac',
  preparing: (name: string) => `${name} (getting ready)`,
  signInAs: (name: string) => `Sign in as ${name}`,
  signedInAs: (name: string) => `Signed in as ${name}`,
  signOut: 'Sign out',
  signInFailed: 'Couldn’t sign in. The simulated server doesn’t answer.',
  syncNow: 'Sync now',
  goOffline: 'Work offline',
  goOnline: 'Go online',
  synced: 'Synced',
  syncing: 'Syncing',
  waiting: (count: number) =>
    count === 1
      ? 'Saved. 1 change waiting to sync'
      : `Saved. ${count} changes waiting to sync`,
  offline: 'Offline. You can go on working here',
  offlineWaiting: (count: number) =>
    count === 1
      ? 'Offline. 1 change is saved here and will sync later'
      : `Offline. ${count} changes are saved here and will sync later`,
  signInAgain: 'Sign in again to go on. Nothing you wrote here is lost.',
  update: 'Update this app to sync. Your changes stay saved here.',
  needsYou: (count: number) =>
    count === 1 ? '1 change needs you' : `${count} changes need you`,
  notReady: 'This workspace isn’t ready here yet. It needs a connection.',
  changedElsewhere:
    'This changed elsewhere. Which version do you want to keep?',
  notTaken: 'This change could not be synced. It is still saved here.',
  noAccess:
    'You no longer have access to this workspace. What you wrote is still here.',
  mine: 'Yours',
  theirs: 'The other one',
  keepMine: 'Keep mine',
  keepTheirs: 'Keep the other one',
  copy: 'Copy text',
  discard: 'Discard my change',
  inTrash: 'In the trash',
  notInTrash: 'Not in the trash',
  isDone: 'Done',
  isOpen: 'Not done',
  empty: 'Empty',
  notSignedOut: (count: number) =>
    count === 1
      ? 'You are still signed in. 1 change is not on the server yet.'
      : `You are still signed in. ${count} changes are not on the server yet.`,
  notConfirmed:
    'You are still signed in. The server hasn’t confirmed that it has everything.',
  tryAgain: 'Try again',
  stay: 'Stay signed in',
};
export type SyncText = typeof en;

const vi: SyncText = {
  label: 'Đồng bộ',
  test: 'Thử nghiệm: máy chủ mô phỏng, công việc giả định',
  place: 'Nơi lưu các công việc này',
  thisMac: 'Chỉ trên máy Mac này',
  preparing: (name) => `${name} (đang chuẩn bị)`,
  signInAs: (name) => `Đăng nhập là ${name}`,
  signedInAs: (name) => `Đã đăng nhập là ${name}`,
  signOut: 'Đăng xuất',
  signInFailed: 'Không đăng nhập được. Máy chủ mô phỏng không trả lời.',
  syncNow: 'Đồng bộ ngay',
  goOffline: 'Làm việc ngoại tuyến',
  goOnline: 'Kết nối lại',
  synced: 'Đã đồng bộ',
  syncing: 'Đang đồng bộ',
  waiting: (count) => `Đã lưu. ${count} thay đổi đang chờ đồng bộ`,
  offline: 'Ngoại tuyến. Bạn vẫn có thể làm việc ở đây',
  offlineWaiting: (count) =>
    `Ngoại tuyến. ${count} thay đổi đã lưu ở đây và sẽ đồng bộ sau`,
  signInAgain:
    'Hãy đăng nhập lại để tiếp tục. Những gì bạn viết ở đây vẫn còn nguyên.',
  update:
    'Hãy cập nhật ứng dụng để đồng bộ. Các thay đổi của bạn vẫn được lưu ở đây.',
  needsYou: (count) => `${count} thay đổi cần bạn xem lại`,
  notReady: 'Không gian làm việc này chưa sẵn sàng ở đây. Cần có kết nối.',
  changedElsewhere: 'Nội dung đã thay đổi ở nơi khác. Bạn muốn giữ bản nào?',
  notTaken: 'Không đồng bộ được thay đổi này. Nó vẫn được lưu ở đây.',
  noAccess:
    'Bạn không còn quyền vào không gian làm việc này. Những gì bạn viết vẫn còn ở đây.',
  mine: 'Bản của bạn',
  theirs: 'Bản kia',
  keepMine: 'Giữ bản của tôi',
  keepTheirs: 'Giữ bản kia',
  copy: 'Sao chép nội dung',
  discard: 'Bỏ thay đổi của tôi',
  inTrash: 'Trong thùng rác',
  notInTrash: 'Không ở trong thùng rác',
  isDone: 'Đã xong',
  isOpen: 'Chưa xong',
  empty: 'Trống',
  notSignedOut: (count) =>
    `Bạn vẫn đang đăng nhập. ${count} thay đổi chưa có trên máy chủ.`,
  notConfirmed:
    'Bạn vẫn đang đăng nhập. Máy chủ chưa xác nhận đã nhận đủ mọi thay đổi.',
  tryAgain: 'Thử lại',
  stay: 'Tiếp tục đăng nhập',
};

export const syncText = (language: Language): SyncText =>
  language === 'vi' ? vi : en;
