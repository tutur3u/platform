const en = {
  go: 'Go',
  mac: 'This Mac',
  lumen: 'Lumen',
  signIn: 'Sign in',
  platform: 'Home',
  tasks: 'Tasks',
  calendar: 'Calendar',
  chat: 'Chat',
  meet: 'Meet',
  mail: 'Mail',
  drive: 'Drive',
  docs: 'Docs',
  contacts: 'Contacts',
  finance: 'Finance',
  forms: 'Forms',
  apps: 'All apps',
  back: 'Back',
  forward: 'Forward',
  view: 'View',
  reload: 'Reload',
  offlineTitle: 'Tuturuuu can’t be reached',
  offlineBody: 'Check your internet connection, then try again.',
  retry: 'Try again',
  unsavedTitle: 'Leave without saving?',
  unsavedBody: 'This page has changes that aren’t saved yet.',
  stay: 'Stay',
  leave: 'Leave',
  screenSharingTitle: 'Screen sharing isn’t available in this version',
  screenSharingBody:
    'To share your screen, join this meeting in your web browser. Camera and microphone work here.',
  browserSignInTitle: 'This sign-in doesn’t work yet',
  browserSignInBody:
    'Google and other browser sign-ins can’t return to this app yet. Sign-in comes with a later update.',
  updateTitle: 'A new version is ready',
  updateBody:
    'Tuturuuu couldn’t install it by itself. Download it from our website and replace this app with it. Your data stays.',
  restartTitle: 'An update is ready',
  restartBody:
    'Restart Tuturuuu to use the new version. If you choose Later, it’s installed when you quit.',
  restartNow: 'Restart Now',
  restartToUpdate: 'Restart to Update',
  otherFileThere:
    'There’s now a different file at the place you chose. Choose again where to save yours.',
  notSavedTitle: 'The file wasn’t saved',
  notSavedBody:
    'Download it again. If that doesn’t help, check the free space on the disk. Nothing has changed in the place you chose.',
  later: 'Later',
  fromLumen: 'Copy data from Lumen',
  download: 'Download',
  channel: 'Channel',
  stable: 'Stable',
};

export type Strings = typeof en;

const vi: Strings = {
  go: 'Đi tới',
  mac: 'Máy này',
  lumen: 'Lumen',
  signIn: 'Đăng nhập',
  platform: 'Trang chủ',
  tasks: 'Công việc',
  calendar: 'Lịch',
  chat: 'Trò chuyện',
  meet: 'Cuộc họp',
  mail: 'Thư',
  drive: 'Tệp',
  docs: 'Tài liệu',
  contacts: 'Danh bạ',
  finance: 'Tài chính',
  forms: 'Biểu mẫu',
  apps: 'Tất cả',
  back: 'Quay lại',
  forward: 'Tiến tới',
  view: 'Xem',
  reload: 'Tải lại',
  offlineTitle: 'Không thể kết nối tới Tuturuuu',
  offlineBody: 'Hãy kiểm tra kết nối mạng rồi thử lại.',
  retry: 'Thử lại',
  unsavedTitle: 'Rời đi mà không lưu?',
  unsavedBody: 'Trang này có thay đổi chưa được lưu.',
  stay: 'Ở lại',
  leave: 'Rời đi',
  screenSharingTitle: 'Phiên bản này chưa hỗ trợ chia sẻ màn hình',
  screenSharingBody:
    'Để chia sẻ màn hình, hãy tham gia cuộc họp bằng trình duyệt web. Camera và micrô vẫn dùng được ở đây.',
  browserSignInTitle: 'Cách đăng nhập này chưa dùng được',
  browserSignInBody:
    'Đăng nhập bằng Google hoặc qua trình duyệt chưa thể quay lại ứng dụng này. Tính năng đăng nhập sẽ có trong một bản cập nhật sau.',
  updateTitle: 'Đã có phiên bản mới',
  updateBody:
    'Tuturuuu chưa thể tự cài đặt phiên bản này. Hãy tải về từ trang web của chúng tôi và thay thế ứng dụng này. Dữ liệu của bạn vẫn được giữ nguyên.',
  restartTitle: 'Bản cập nhật đã sẵn sàng',
  restartBody:
    'Hãy khởi động lại Tuturuuu để dùng phiên bản mới. Nếu bạn chọn Để sau, bản này sẽ được cài đặt khi bạn thoát ứng dụng.',
  restartNow: 'Khởi động lại ngay',
  restartToUpdate: 'Khởi động lại để cập nhật',
  otherFileThere:
    'Ở nơi bạn đã chọn giờ có một tệp khác. Hãy chọn lại nơi lưu tệp của bạn.',
  notSavedTitle: 'Tệp chưa được lưu',
  notSavedBody:
    'Hãy tải lại tệp. Nếu vẫn không được, hãy kiểm tra dung lượng trống của ổ đĩa. Không có gì thay đổi ở nơi bạn đã chọn.',
  later: 'Để sau',
  fromLumen: 'Sao chép dữ liệu từ Lumen',
  download: 'Tải về',
  channel: 'Kênh',
  stable: 'Ổn định',
};

export function languageOf(locale: string): 'en' | 'vi' {
  return /^vi(?:-|_|$)/i.test(locale) ? 'vi' : 'en';
}

export function stringsFor(locale: string): Strings {
  return languageOf(locale) === 'vi' ? vi : en;
}
