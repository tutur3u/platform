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
  browserSignInTitle: 'Use an email code to sign in here',
  browserSignInBody:
    'Google and other browser sign-ins can’t return to this app yet. Enter your email and use the code we send you.',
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
  browserSignInTitle: 'Hãy dùng mã email để đăng nhập tại đây',
  browserSignInBody:
    'Đăng nhập bằng Google hoặc qua trình duyệt chưa thể quay lại ứng dụng này. Hãy nhập email và dùng mã chúng tôi gửi cho bạn.',
};

export function languageOf(locale: string): 'en' | 'vi' {
  return /^vi(?:-|_|$)/i.test(locale) ? 'vi' : 'en';
}

export function stringsFor(locale: string): Strings {
  return languageOf(locale) === 'vi' ? vi : en;
}
