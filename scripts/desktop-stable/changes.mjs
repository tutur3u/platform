/**
 * What the page "What's new" tells, for people who had 1.0. Everything here is
 * public. The source has a list for each day of the test apps, which is far too
 * long for them. Its tests read this list too, once `make.mjs` has written it.
 * The first five show at once.
 */
const OWN = [
  // First, because files that people already have may be incomplete.
  {
    id: 'v112-research-export',
    about: 'lumen',
    kind: 'new',
    text: {
      en: 'You can save your research as a TAR file again: open Settings → Data and choose “Export with files”. TAR files saved in 1.0.0 may be empty or incomplete, so keep your originals.',
      vi: 'Bạn lại có thể lưu dữ liệu nghiên cứu thành tệp TAR: mở Cài đặt → Dữ liệu rồi chọn “Xuất kèm tệp”. Tệp TAR lưu trong bản 1.0.0 có thể trống hoặc thiếu nội dung, vì vậy hãy giữ lại bản gốc.',
    },
  },
  {
    id: 'v112-lumen-pages',
    about: 'lumen',
    kind: 'new',
    text: {
      en: 'You can chat, manage projects, add files, and add, edit and delete records and memories. You can’t yet import a library, restore a library backup, create or change datasets, change your profile or run Autopilot in the background. You don’t need the separate Lumen app. Its data isn’t imported automatically.',
      vi: 'Bạn có thể trò chuyện, quản lý dự án, thêm tệp và thêm, sửa hoặc xóa bản ghi, ghi nhớ. Bạn chưa thể nhập thư viện, khôi phục thư viện từ bản sao lưu, tạo hoặc thay đổi bộ dữ liệu, thay đổi hồ sơ hay chạy Autopilot trong nền. Bạn không cần ứng dụng Lumen riêng. Dữ liệu từ ứng dụng đó sẽ không được tự động nhập.',
    },
  },
  {
    id: 'v110-chat',
    about: 'chat',
    kind: 'new',
    text: {
      en: 'Chat has a page here. It answers with an AI model on this Mac or with a key you saved earlier, and shows you how to get a model if there is none. Chat can turn off web search for your project.',
      vi: 'Trò chuyện có trang riêng ở đây. Trò chuyện trả lời bằng một mô hình AI trên máy Mac này hoặc bằng khóa bạn đã lưu trước đây, và chỉ cách tải mô hình nếu máy chưa có. Bạn có thể tắt tìm kiếm trên web cho dự án trong Trò chuyện.',
    },
    open: 'app',
  },
  {
    id: 'v110-documents',
    about: 'docs',
    kind: 'new',
    text: {
      en: 'Docs, Sheets, Slides, Whiteboards and Forms have pages here. What you make there is saved on this Mac.',
      vi: 'Tài liệu, Bảng tính, Trình chiếu, Bảng trắng và Biểu mẫu có trang riêng ở đây. Những gì bạn tạo được lưu trên máy Mac này.',
    },
    open: 'app',
  },
  {
    id: 'v110-go-back',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'To return to 1.0 with an existing planner, choose the newest copy for 1.0 in File > Go back to a copy…',
      vi: 'Để mở lại sổ có sẵn bằng 1.0, chọn bản mới nhất mở được bằng 1.0 trong Tệp > Quay về bản sao trước…',
    },
  },
  {
    id: 'v110-saved-keys',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'Saving, changing and removing AI keys isn’t available in this version. Keys you saved earlier still work. To stop using an old key, cancel it at the service.',
      vi: 'Phiên bản này chưa có tính năng lưu, thay đổi và gỡ khóa AI. Các khóa bạn đã lưu trước đây vẫn dùng được. Để ngừng dùng một khóa cũ, hãy hủy khóa đó tại dịch vụ đã cấp.',
    },
    open: '/settings/models',
  },
];

/** What people with 1.1.1 get new. The notes of the release name each of them. */
export const NEW_SINCE_111 = [
  'mira-messages',
  'mira-message-box',
  'records-edit',
  'memories-edit',
  'projects-manage',
  'lumen-backup-export',
  'says-it-was-updated',
  'lock-after-a-day',
  'chat-details-stay',
  'update-notice-only-when-needed',
  'update-password-again',
];
/** Changes of the source that are true here as they stand. */
const KEPT = [
  ...NEW_SINCE_111,
  'new-sidebar',
  'notes-page',
  'settings-over-all',
  'contacts-page',
  'lms-page',
  'sidebar-workspaces',
  'sidebar-rows',
  'sidebar-folds',
  'storage-page',
  'notifications-page',
  'app-lock-page',
  'about-page',
  'storefront-by-name',
  'open-source-licences',
];

/** By major and minor version. */
const NEWS = { 1.1: { own: OWN, kept: KEPT } };

/** Without words of its own, a version cannot be made. */
export function newsFor(version) {
  const line = String(version).split('.').slice(0, 2).join('.');
  if (!Object.hasOwn(NEWS, line))
    throw new Error(`"What's new" has no words for ${version}`);
  return NEWS[line];
}
