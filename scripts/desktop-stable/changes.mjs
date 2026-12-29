/**
 * What the page "What's new" tells, for people who had 1.0. Everything here is
 * public. The source has a list for each day of the test apps, which is far too
 * long for them. Its tests read this list too, once `make.mjs` has written it.
 * The first five show at once.
 */
const research = {
  id: 'v110-research-export',
  about: 'lumen',
  kind: 'new',
  text: {
    en: 'You can’t export research as a TAR file in 1.1.0. If you need a copy, export it in 1.0.3 before updating. Your research stays on this Mac, and export returns in a later version.',
    vi: 'Bạn không thể xuất dữ liệu nghiên cứu thành tệp TAR trong bản 1.1.0. Nếu cần bản sao, hãy xuất dữ liệu trong bản 1.0.3 trước khi cập nhật. Dữ liệu nghiên cứu vẫn nằm trên máy Mac này và tính năng xuất sẽ trở lại trong một phiên bản sau.',
  },
};

const OWN = [
  {
    id: 'v110-lumen-pages',
    about: 'lumen',
    kind: 'new',
    text: {
      en: 'Records, Graph and Memory of Lumen are now pages of this app. You can chat and browse existing projects, records and memories. You can’t yet create, rename or delete projects, edit records or memories, import or export a library, add files as sources, or create or restore a library backup here. The separate Lumen app is not required.',
      vi: 'Bản ghi, Đồ thị và Ghi nhớ của Lumen nay là các trang trong ứng dụng này. Bạn có thể trò chuyện và xem các dự án, bản ghi và ghi nhớ đã có. Tại đây, bạn chưa thể tạo, đổi tên hay xóa dự án, sửa bản ghi hay ghi nhớ, nhập hay xuất thư viện, thêm tệp làm nguồn, hoặc tạo hay khôi phục bản sao lưu thư viện. Bạn không cần ứng dụng Lumen riêng.',
    },
  },
  {
    id: 'v110-chat',
    about: 'chat',
    kind: 'new',
    text: {
      en: 'Chat has a page here. Choose an available model or open Mira on the web. Chat can turn off web search for your project.',
      vi: 'Trò chuyện có trang riêng ở đây. Chọn một mô hình có sẵn hoặc mở Mira trên web. Bạn có thể tắt tìm kiếm trên web cho dự án trong Trò chuyện.',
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
      en: 'Removing a key affects all projects using it. You can’t add it back in this version.',
      vi: 'Gỡ khóa ảnh hưởng đến mọi dự án dùng khóa đó. Bạn không thể thêm lại khóa trong phiên bản này.',
    },
    open: '/settings/models',
  },
];

/** Changes of the source that are true here as they stand. */
const KEPT = [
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

/** By major and minor version. The TAR warning applies only to 1.1.0. */
const NEWS = { 1.1: { own: OWN, kept: KEPT } };

/** Without words of its own, a version cannot be made. */
export function newsFor(version) {
  const line = String(version).split('.').slice(0, 2).join('.');
  if (!Object.hasOwn(NEWS, line))
    throw new Error(`"What's new" has no words for ${version}`);
  if (version === '1.1.0') return { own: [research, ...OWN], kept: KEPT };
  return NEWS[line];
}
