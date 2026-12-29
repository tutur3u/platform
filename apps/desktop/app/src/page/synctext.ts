import type { Language } from './dates.ts';

const en = {
  label: 'Sync',
  test: 'Test: simulated server, invented tasks',
  testHere:
    'Test only. This server is simulated and its tasks are invented. Don’t enter real work here.',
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
  unreadable:
    'Some saved work can’t be opened right now. It is kept, and you can’t sign out until it opens again.',
  draftAway:
    'The workspace of this new task isn’t open here any more. The task was not added anywhere. Copy the text, or empty the field to go on.',
  draftShut:
    'This workspace is closed right now. Your new task was not added yet. You can go on when it opens again, or copy the text.',
  listAway:
    'The list of this new task is no longer there. Choose another list, or copy the text.',
  nameAway:
    'This workspace closed while you were writing this list name. It may not be saved.',
  changedElsewhere:
    'This changed elsewhere. Which version do you want to keep?',
  trashedElsewhere:
    'This was put in the trash elsewhere. If you keep yours, it comes back.',
  listStays:
    'This list changed elsewhere, or has tasks that you haven’t seen. It wasn’t deleted. You can look at it and delete it again.',
  notTaken: 'This change could not be synced. It is still saved here.',
  noAccess:
    'You no longer have access to this workspace. What you wrote is still here.',
  mine: 'Yours',
  theirs: 'The other one',
  keepMine: 'Keep mine',
  keepTheirs: 'Keep the other one',
  keepList: 'Show the list again',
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
  testHere:
    'Chỉ để thử nghiệm. Máy chủ này là mô phỏng và các công việc là giả định. Đừng nhập công việc thật vào đây.',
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
  unreadable:
    'Hiện không mở được một số nội dung đã lưu. Nội dung vẫn được giữ lại, và bạn chưa thể đăng xuất cho đến khi mở lại được.',
  draftAway:
    'Không gian làm việc của công việc mới này không còn mở ở đây. Công việc chưa được thêm vào đâu cả. Hãy sao chép nội dung, hoặc xoá hết chữ trong ô để tiếp tục.',
  draftShut:
    'Không gian làm việc này hiện đang đóng. Công việc mới của bạn chưa được thêm. Bạn có thể tiếp tục khi nó mở lại, hoặc sao chép nội dung.',
  listAway:
    'Danh sách của công việc mới này không còn nữa. Hãy chọn danh sách khác, hoặc sao chép nội dung.',
  nameAway:
    'Không gian làm việc đã đóng khi bạn đang viết tên danh sách này. Tên có thể chưa được lưu.',
  changedElsewhere: 'Nội dung đã thay đổi ở nơi khác. Bạn muốn giữ bản nào?',
  trashedElsewhere:
    'Mục này đã được chuyển vào thùng rác ở nơi khác. Nếu bạn giữ bản của mình, mục này sẽ được khôi phục.',
  listStays:
    'Danh sách này đã thay đổi ở nơi khác, hoặc có công việc bạn chưa xem. Danh sách chưa bị xoá. Bạn có thể xem rồi xoá lại.',
  notTaken: 'Không đồng bộ được thay đổi này. Nó vẫn được lưu ở đây.',
  noAccess:
    'Bạn không còn quyền vào không gian làm việc này. Những gì bạn viết vẫn còn ở đây.',
  mine: 'Bản của bạn',
  theirs: 'Bản kia',
  keepMine: 'Giữ bản của tôi',
  keepTheirs: 'Giữ bản kia',
  keepList: 'Hiện lại danh sách',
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
