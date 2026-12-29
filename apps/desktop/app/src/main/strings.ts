import { PRODUCT_NAME } from './config.ts';

const en = {
  olderTitle: 'Before you use this new version',
  olderQuit: 'Quit',
  olderGoOn: 'Go on',
  olderDetail:
    'You can chat and browse existing projects, records and memories. You can’t yet create, rename or delete projects, edit records or memories, import or export a library, add files as sources, or create or restore a library backup here. You also can’t manage datasets or profiles, review learning, run Autopilot in the background, use skills or install local models. You don’t need the separate Lumen app. Its data isn’t imported automatically.\n\nTo go back, if your planner requires a newer version, choose File → Go back to a copy → Newest copy for 1.0. This copy excludes later changes. Then reinstall 1.0.0 from tuturuuu.com/download.',
  go: 'Go',
  mac: 'Only on this Mac',
  /** Where the open app saves. It may still ask a service elsewhere. */
  you: 'Your account',
  unread: 'unread',
  online: 'Online',
  inAccount: 'In your account',
  onThisMac: 'On this computer',
  library: 'Choose a workspace',
  joinLibrary: 'Create or join a workspace on Home',
  autoSidebar: 'Expand on hover',
  resizeSidebar: 'Resize sidebar',
  sidebar: 'Fold or open the sidebar',
  search: 'Search',
  lumen: 'Lumen',
  lumenSettings: 'Lumen Settings…',
  lumenGraph: 'Lumen Graph',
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
  about: `About ${PRODUCT_NAME}`,
  settings: 'Settings',
  apps: 'Apps',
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
  linkTitle: 'Open this link in your browser?',
  linkOpen: 'Open',
  linkStay: 'Cancel',
  screenSharingOpen: 'Open this call in your browser',
  screenSharingTitle: 'Screen sharing isn’t available in this version',
  screenSharingBody:
    'Join in your browser to share your screen. Mute one microphone to avoid an echo.',
  browserWaiting: 'Continue in your browser',
  browserSignInTitle: 'Sign in with your email here',
  browserSignInBody:
    'Google and other browser sign-ins can’t return to this app yet. Use your email and password instead.',
  updateTitle: 'A new version is ready',
  updateBody:
    'Tuturuuu couldn’t install it by itself. Download it from our website and replace this app with it. Your data stays.',
  otherFileThere:
    'There’s now a different file at the place you chose. Choose again where to save yours.',
  notSavedTitle: 'The file wasn’t saved',
  notSavedBody:
    'Download it again. If that doesn’t help, check the free space on the disk. Nothing has changed in the place you chose.',
  later: 'Later',
  download: 'Download',
};

export type Strings = typeof en;

const vi: Strings = {
  olderTitle: 'Trước khi bạn dùng phiên bản mới này',
  olderQuit: 'Thoát',
  olderGoOn: 'Tiếp tục',
  olderDetail:
    'Bạn có thể trò chuyện và xem các dự án, bản ghi và ký ức hiện có. Bạn chưa thể tạo, đổi tên hoặc xóa dự án, sửa bản ghi hoặc ký ức, nhập hoặc xuất thư viện, thêm tệp làm nguồn, tạo bản sao lưu hoặc khôi phục thư viện từ bản sao lưu. Bạn cũng chưa thể quản lý tập dữ liệu hoặc hồ sơ, xem xét nội dung đã học, chạy Autopilot trong nền, dùng kỹ năng hoặc cài đặt mô hình cục bộ. Bạn không cần ứng dụng Lumen riêng. Dữ liệu từ ứng dụng đó sẽ không được tự động nhập.\n\nĐể quay lại, nếu dữ liệu lập kế hoạch cần phiên bản mới hơn, hãy chọn Tệp → Quay về bản sao trước → Bản mới nhất mở được bằng 1.0. Bản sao không có các thay đổi về sau. Sau đó, cài lại 1.0.0 từ tuturuuu.com/download.',
  go: 'Đi tới',
  mac: 'Chỉ trên máy này',
  you: 'Tài khoản của bạn',
  unread: 'chưa đọc',
  online: 'Trực tuyến',
  inAccount: 'Trong tài khoản của bạn',
  onThisMac: 'Trên máy này',
  library: 'Chọn không gian làm việc',
  joinLibrary: 'Tạo hoặc tham gia không gian làm việc ở Trang chủ',
  autoSidebar: 'Mở rộng khi di chuột',
  resizeSidebar: 'Đổi độ rộng thanh bên',
  sidebar: 'Thu gọn hoặc mở rộng thanh bên',
  search: 'Tìm kiếm',
  lumen: 'Lumen',
  lumenSettings: 'Cài đặt Lumen…',
  lumenGraph: 'Đồ thị Lumen',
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
  about: `Giới thiệu ${PRODUCT_NAME}`,
  settings: 'Cài đặt',
  apps: 'Ứng dụng',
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
  linkTitle: 'Mở liên kết này trong trình duyệt?',
  linkOpen: 'Mở',
  linkStay: 'Hủy',
  screenSharingOpen: 'Mở cuộc gọi này trong trình duyệt',
  screenSharingTitle: 'Phiên bản này chưa hỗ trợ chia sẻ màn hình',
  screenSharingBody:
    'Tham gia bằng trình duyệt để chia sẻ màn hình. Hãy tắt một micrô để tránh tiếng vọng.',
  browserWaiting: 'Hoàn tất đăng nhập trong trình duyệt',
  browserSignInTitle: 'Hãy đăng nhập bằng email tại đây',
  browserSignInBody:
    'Đăng nhập bằng Google hoặc qua trình duyệt chưa thể quay lại ứng dụng này. Hãy dùng email và mật khẩu của bạn.',
  updateTitle: 'Đã có phiên bản mới',
  updateBody:
    'Tuturuuu chưa thể tự cài đặt phiên bản này. Hãy tải về từ trang web của chúng tôi và thay thế ứng dụng này. Dữ liệu của bạn vẫn được giữ nguyên.',
  otherFileThere:
    'Ở nơi bạn đã chọn giờ có một tệp khác. Hãy chọn lại nơi lưu tệp của bạn.',
  notSavedTitle: 'Tệp chưa được lưu',
  notSavedBody:
    'Hãy tải lại tệp. Nếu vẫn không được, hãy kiểm tra dung lượng trống của ổ đĩa. Không có gì thay đổi ở nơi bạn đã chọn.',
  later: 'Để sau',
  download: 'Tải về',
};

export function languageOf(locale: string): 'en' | 'vi' {
  return /^vi(?:-|_|$)/i.test(locale) ? 'vi' : 'en';
}

export function stringsFor(locale: string): Strings {
  return languageOf(locale) === 'vi' ? vi : en;
}
