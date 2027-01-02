import type { UpdateFault, UpdateNews, UpdateStep } from './updates.ts';

/** The words for updates in Settings and in the menu, so that both say the same. */
export const updatesEn = {
  'appUpdates.title': 'Updates',
  'appUpdates.idle': 'Not checked since the app opened',
  'appUpdates.checking': 'Looking for updates…',
  'appUpdates.none': 'You have the newest version',
  'appUpdates.unoffered': 'No update is being offered right now',
  'appUpdates.offerEnded': 'The last offer expired: {when}',
  'appUpdates.loading': 'Downloading the new version…',
  'appUpdates.available': 'A new version is available',
  'appUpdates.ready': 'A new version is ready',
  'appUpdates.preparing': 'Preparing the new version…',
  'appUpdates.installing': 'Installing the new version…',
  'appUpdates.failedCheck': 'Couldn’t check for updates',
  'appUpdates.failedDownload': 'Couldn’t download the new version',
  'appUpdates.failedPrepare': 'Couldn’t prepare the new version',
  'appUpdates.failedInstall': 'Couldn’t install the new version',
  'appUpdates.offline':
    'The update server can’t be reached. Check your connection.',
  'appUpdates.server': 'The update server didn’t give a valid answer.',
  'appUpdates.blocked': 'This Mac or account can’t update right now.',
  'appUpdates.refused':
    'The new version didn’t pass the safety check, so it wasn’t installed.',
  'appUpdates.skipped':
    'This version didn’t start properly here, so the last one came back. The next version will be offered as usual.',
  'appUpdates.declined':
    'macOS needs the OK of an administrator for this. Try again, or ask whoever manages this Mac.',
  'appUpdates.space': 'There isn’t enough free space on this Mac.',
  'appUpdates.unknown': 'Something went wrong.',
  'appUpdates.soFar': 'So far: {size}',
  'appUpdates.loadingSize': 'Downloading, {size}',
  'appUpdates.putOff':
    'Still ready. It will be tried again when you next quit.',
  'appUpdates.current': 'Current version: {version}',
  'appUpdates.next': 'New version: {version}',
  'appUpdates.checkedAt': 'Last successful check: {when}',
  'appUpdates.neverChecked': 'No successful check yet',
  'appUpdates.auto': 'Update automatically',
  'appUpdates.when': 'Install updates',
  'appUpdates.whenIdle': 'When idle',
  'appUpdates.whenAsk': 'Ask first',
  'appUpdates.whenQuit': 'On next quit',
  'appUpdates.choose': 'Choose when',
  'appUpdates.check': 'Check for updates',
  'appUpdates.retry': 'Try again',
  'appUpdates.accept': 'Download',
  'appUpdates.install': 'Install now',
  'appUpdates.showNotice': 'Show update notice',
  'appUpdates.enrollment': 'Enrollment',
  'appUpdates.enrolled': 'This Mac is enrolled',
  'appUpdates.notEnrolled': 'This Mac isn’t enrolled',
  'appUpdates.enrollUnknown':
    'Confirmed only when this Mac downloads an update',
  'appUpdates.enroll': 'Enroll this Mac…',
  'appUpdates.channel': 'Version channel',
  'appUpdates.notThere': '{name} (not available yet)',
  'appUpdates.noChannel': 'Switching isn’t available in this version yet.',
  'appUpdates.channelHint':
    'Each one is an app of its own. What is on this Mac isn’t shared between them.',
  'appUpdates.backup': 'Backup',
  'appUpdates.backupHint':
    'Saves the open planner as one file, such as tasks, events and notes. Chats aren’t included.',
  'appUpdates.export': 'Export a copy',
  'appUpdates.notSaved': 'That didn’t work. Nothing was changed.',
} as const;

export const updatesVi: Record<keyof typeof updatesEn, string> = {
  'appUpdates.title': 'Cập nhật',
  'appUpdates.idle': 'Chưa kiểm tra từ khi mở ứng dụng',
  'appUpdates.checking': 'Đang tìm bản cập nhật…',
  'appUpdates.none': 'Bạn đang dùng phiên bản mới nhất',
  'appUpdates.unoffered': 'Hiện chưa có bản cập nhật nào được cung cấp',
  'appUpdates.offerEnded': 'Lần cung cấp gần nhất đã hết hạn: {when}',
  'appUpdates.loading': 'Đang tải phiên bản mới…',
  'appUpdates.available': 'Có phiên bản mới',
  'appUpdates.ready': 'Phiên bản mới đã sẵn sàng',
  'appUpdates.preparing': 'Đang chuẩn bị phiên bản mới…',
  'appUpdates.installing': 'Đang cài đặt phiên bản mới…',
  'appUpdates.failedCheck': 'Không kiểm tra được bản cập nhật',
  'appUpdates.failedDownload': 'Không tải được phiên bản mới',
  'appUpdates.failedPrepare': 'Không chuẩn bị được phiên bản mới',
  'appUpdates.failedInstall': 'Không cài đặt được phiên bản mới',
  'appUpdates.offline':
    'Không kết nối được với máy chủ cập nhật. Hãy kiểm tra mạng.',
  'appUpdates.server': 'Máy chủ cập nhật không trả lời hợp lệ.',
  'appUpdates.blocked': 'Máy Mac hoặc tài khoản này hiện không thể cập nhật.',
  'appUpdates.refused':
    'Phiên bản mới không qua được bước kiểm tra an toàn nên chưa được cài đặt.',
  'appUpdates.skipped':
    'Phiên bản này không khởi động đúng trên máy này nên phiên bản trước đã được khôi phục. Phiên bản tiếp theo vẫn sẽ được cung cấp.',
  'appUpdates.declined':
    'macOS cần quản trị viên đồng ý. Hãy thử lại hoặc hỏi người quản lý máy Mac này.',
  'appUpdates.space': 'Máy Mac này không còn đủ dung lượng trống.',
  'appUpdates.unknown': 'Đã xảy ra lỗi.',
  'appUpdates.soFar': 'Đã tải: {size}',
  'appUpdates.loadingSize': 'Đang tải, {size}',
  'appUpdates.putOff':
    'Vẫn sẵn sàng. Sẽ thử lại khi bạn thoát ứng dụng lần tới.',
  'appUpdates.current': 'Phiên bản hiện tại: {version}',
  'appUpdates.next': 'Phiên bản mới: {version}',
  'appUpdates.checkedAt': 'Lần kiểm tra thành công gần nhất: {when}',
  'appUpdates.neverChecked': 'Chưa có lần kiểm tra nào thành công',
  'appUpdates.auto': 'Tự động cập nhật',
  'appUpdates.when': 'Cài đặt bản cập nhật',
  'appUpdates.whenIdle': 'Khi không dùng Tuturuuu',
  'appUpdates.whenAsk': 'Hỏi trước',
  'appUpdates.whenQuit': 'Khi thoát ứng dụng',
  'appUpdates.choose': 'Chọn thời điểm',
  'appUpdates.check': 'Kiểm tra bản cập nhật',
  'appUpdates.retry': 'Thử lại',
  'appUpdates.accept': 'Tải xuống',
  'appUpdates.install': 'Cài đặt ngay',
  'appUpdates.showNotice': 'Hiện thông báo cập nhật',
  'appUpdates.enrollment': 'Đăng ký máy',
  'appUpdates.enrolled': 'Máy Mac này đã được đăng ký',
  'appUpdates.notEnrolled': 'Máy Mac này chưa được đăng ký',
  'appUpdates.enrollUnknown':
    'Chỉ được xác nhận khi máy Mac này tải bản cập nhật',
  'appUpdates.enroll': 'Đăng ký máy Mac này…',
  'appUpdates.channel': 'Kênh phiên bản',
  'appUpdates.notThere': '{name} (chưa có)',
  'appUpdates.noChannel': 'Phiên bản này chưa hỗ trợ chuyển kênh.',
  'appUpdates.channelHint':
    'Mỗi kênh là một ứng dụng riêng. Dữ liệu trên máy Mac này không dùng chung giữa các kênh.',
  'appUpdates.backup': 'Sao lưu',
  'appUpdates.backupHint':
    'Lưu sổ kế hoạch đang mở thành một tệp, như công việc, sự kiện và ghi chú. Không gồm các cuộc trò chuyện.',
  'appUpdates.export': 'Xuất bản sao',
  'appUpdates.notSaved': 'Không thực hiện được. Chưa có gì thay đổi.',
};

type Key = keyof typeof updatesEn;
const STATES: Record<Exclude<UpdateNews['is'], 'failed'>, Key> = {
  idle: 'appUpdates.idle',
  checking: 'appUpdates.checking',
  none: 'appUpdates.none',
  unoffered: 'appUpdates.unoffered',
  loading: 'appUpdates.loading',
  available: 'appUpdates.available',
  preparing: 'appUpdates.preparing',
  ready: 'appUpdates.ready',
  installing: 'appUpdates.installing',
};
const FAILED: Record<UpdateStep, Key> = {
  check: 'appUpdates.failedCheck',
  download: 'appUpdates.failedDownload',
  prepare: 'appUpdates.failedPrepare',
  install: 'appUpdates.failedInstall',
};
export const stateKey = ({ is, failed }: UpdateNews): Key =>
  is === 'failed' ? FAILED[failed ?? 'check'] : STATES[is];
export const UPDATE_FAULTS: Record<UpdateFault, Key> = {
  offline: 'appUpdates.offline',
  server: 'appUpdates.server',
  blocked: 'appUpdates.blocked',
  refused: 'appUpdates.refused',
  skipped: 'appUpdates.skipped',
  declined: 'appUpdates.declined',
  space: 'appUpdates.space',
  unknown: 'appUpdates.unknown',
};
export const UPDATE_WHENS = {
  idle: 'appUpdates.whenIdle',
  ask: 'appUpdates.whenAsk',
  quit: 'appUpdates.whenQuit',
} as const;
export const ENROLLMENTS = {
  enrolled: 'appUpdates.enrolled',
  needed: 'appUpdates.notEnrolled',
  unknown: 'appUpdates.enrollUnknown',
} as const;
