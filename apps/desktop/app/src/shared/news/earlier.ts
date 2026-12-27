import type { Change } from './entries.ts';

export const EARLIER: readonly Change[] = [
  {
    id: 'settings-in-menu',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Click your name at the bottom of the sidebar. Settings is in that menu now, and the menu fits even a small window.',
      vi: 'Bấm vào tên của bạn ở cuối thanh bên. Cài đặt nay nằm trong trình đơn đó, và trình đơn hiện đủ cả khi cửa sổ nhỏ.',
    },
  },
  {
    id: 'sidebar-less-text',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'The sidebar no longer says “Needs internet”. Apps that save here still say “Saved on this Mac”.',
      vi: 'Thanh bên không còn ghi “Cần có mạng”. Ứng dụng nào lưu ở đây vẫn ghi “Lưu trên máy này”.',
    },
  },
  {
    id: 'new-sidebar',
    about: 'tuturuuu',
    kind: 'new',
    headline: { en: 'A new sidebar', vi: 'Thanh bên mới' },
    text: {
      en: 'At the top, choose between your account and what’s only on this Mac. Home, Tasks and Calendar then open there.',
      vi: 'Ở trên cùng, bạn chọn giữa tài khoản và những gì chỉ có trên máy này. Trang chủ, Công việc và Lịch sẽ mở theo lựa chọn đó.',
    },
    picture: 'sidebar',
    shows: {
      en: 'The sidebar with “Only on this Mac” chosen, beside the page “Apps”',
      vi: 'Thanh bên đang chọn “Chỉ trên máy này”, bên cạnh là trang “Ứng dụng”',
    },
    open: '/apps',
  },
  {
    id: 'settings-over-all',
    about: 'tuturuuu',
    kind: 'new',
    headline: { en: 'Settings in one place', vi: 'Mọi cài đặt ở một nơi' },
    text: {
      en: 'Settings opens over what you’re doing, and closes back to it. Every page is in one list that you can search.',
      vi: 'Cài đặt mở ngay trên việc bạn đang làm, đóng lại là bạn quay về đúng chỗ đó. Mọi trang nằm trong một danh sách có thể tìm kiếm.',
    },
    picture: 'settings',
    shows: {
      en: 'Settings at the page Appearance, with the list of all pages beside it',
      vi: 'Cài đặt đang mở trang Giao diện, bên cạnh là danh sách mọi trang',
    },
    open: '/settings/appearance',
  },
  {
    id: 'storage-page',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Settings says where each app saves, and which ones need the internet.',
      vi: 'Cài đặt cho biết mỗi ứng dụng lưu ở đâu và ứng dụng nào cần có mạng.',
    },
    open: '/settings/storage',
  },
  {
    id: 'lms-page',
    about: 'lms',
    kind: 'new',
    text: {
      en: 'LMS has its own page for school administrators.',
      vi: 'LMS có trang riêng dành cho quản trị viên trường học.',
    },
    open: 'app',
  },
  {
    id: 'sidebar-workspaces',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'The sidebar names your workspace. Click the name to go to another one.',
      vi: 'Thanh bên hiện tên không gian làm việc của bạn. Bấm vào tên để chuyển sang nơi khác.',
    },
  },
  {
    id: 'whats-new-by-build',
    about: 'tuturuuu',
    kind: 'new',
    headline: {
      en: 'See what each update brought',
      vi: 'Xem mỗi bản cập nhật có gì mới',
    },
    text: {
      en: 'This page lists the updates by day, with the newest at the top. Large changes have a picture. Click it to see it larger.',
      vi: 'Trang này xếp các bản cập nhật theo ngày, bản mới nhất ở trên cùng. Thay đổi lớn có hình. Bấm vào hình để xem lớn hơn.',
    },
    picture: 'whats-new',
    shows: {
      en: 'The page “What’s new” with an update and its picture',
      vi: 'Trang “Có gì mới” với một bản cập nhật và hình của nó',
    },
  },
  {
    id: 'whats-new-easier-to-read',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: '“What’s new” is easier to read: **more space**, small buttons in one column, and texts with headings, lists and links.',
      vi: 'Trang “Có gì mới” dễ đọc hơn: **thoáng hơn**, các nút nhỏ thẳng một cột, nội dung có tiêu đề, danh sách và liên kết.',
    },
  },
  {
    id: 'whats-new-headlines',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: '“What’s new” now shows the changes of each version under “New”, “Better” and “Fixed”.',
      vi: 'Trang “Có gì mới” nay xếp các thay đổi của mỗi phiên bản dưới “Mới”, “Tốt hơn” và “Đã sửa”.',
    },
  },
  {
    id: 'person-menu',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Your picture stands beside your name in the sidebar. Its menu now has your workspaces, your accounts, the theme and the width of the sidebar.',
      vi: 'Ảnh của bạn hiện cạnh tên ở thanh bên. Trình đơn ở đó nay có không gian làm việc, tài khoản, giao diện và độ rộng của thanh bên.',
    },
  },
  {
    id: 'notifications-in-app',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['canary'],
    text: {
      en: 'Notifications open in the app. Group them by time or by app, and mark several as read at once.',
      vi: 'Thông báo mở ngay trong ứng dụng. Bạn có thể nhóm theo thời gian hoặc theo ứng dụng và đánh dấu đã đọc nhiều mục cùng lúc.',
    },
  },
  {
    id: 'person-menu-plan',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'The menu at your name opens your current plan.',
      vi: 'Trình đơn ở tên của bạn mở được gói hiện tại.',
    },
  },
  {
    id: 'sidebar-rows',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'The sidebar shows two rows of apps. Choose one, three or all of them in Settings.',
      vi: 'Thanh bên hiện hai hàng ứng dụng. Bạn có thể chọn một, ba hoặc tất cả trong Cài đặt.',
    },
    open: '/settings/appearance',
  },
  {
    id: 'sidebar-folds',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Fold the sidebar to leave more room for your work.',
      vi: 'Thu gọn thanh bên để có thêm chỗ làm việc.',
    },
  },
  {
    id: 'tasks-calendar-settings',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Settings has a page for Tasks and one for Calendar.',
      vi: 'Cài đặt có một trang cho Công việc và một trang cho Lịch.',
    },
    open: '/settings/tasks',
  },
  {
    id: 'contacts-settings',
    about: 'contacts',
    kind: 'new',
    text: {
      en: 'Choose in Settings how your list of users opens, and the color of names that need attention.',
      vi: 'Chọn trong Cài đặt cách danh sách người dùng mở ra và màu của những tên cần chú ý.',
    },
    open: '/settings/contacts',
  },
  {
    id: 'storage-both-places',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'Settings shows both places of an app: in your account and on this Mac.',
      vi: 'Cài đặt nay ghi rõ từng nơi của mỗi ứng dụng: trong tài khoản và trên máy này.',
    },
    open: '/settings/storage',
  },
  {
    id: 'app-lock-page',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'App Lock has its own page in Settings.',
      vi: 'Khóa ứng dụng có trang riêng trong Cài đặt.',
    },
    open: '/settings/privacy',
  },
  {
    id: 'about-page',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: '“About” shows the version and build you have, and copies them for you.',
      vi: 'Mục “Giới thiệu” cho biết phiên bản và bản dựng bạn đang dùng, và sao chép giúp bạn.',
    },
    open: '/settings/about',
  },
  {
    id: 'notifications-page',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Choose in Settings which emails and phone messages your account sends you.',
      vi: 'Chọn trong Cài đặt những email và thông báo điện thoại mà tài khoản gửi cho bạn.',
    },
    open: '/settings/notifications',
  },
  {
    id: 'bar-starts-small',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'The bar starts with Tasks and Calendar. You choose the others under “Apps”.',
      vi: 'Thanh ứng dụng bắt đầu với Công việc và Lịch. Bạn chọn thêm ứng dụng khác trong mục “Ứng dụng”.',
    },
    open: '/apps',
  },
  {
    id: 'mail-worlds-logos',
    about: 'mail',
    kind: 'better',
    text: {
      en: 'Mail and Worlds have their own logos.',
      vi: 'Thư và Worlds có logo riêng.',
    },
  },
  {
    id: 'bar-scrolls',
    about: 'tuturuuu',
    kind: 'fixed',
    text: {
      en: 'Settings and “Apps” stay in view when the bar holds many apps.',
      vi: 'Cài đặt và mục “Ứng dụng” luôn hiển thị khi thanh có nhiều ứng dụng.',
    },
  },
  {
    id: 'tools-once',
    about: 'tools',
    kind: 'fixed',
    text: {
      en: 'Tools is listed only once in “Apps”.',
      vi: 'Công cụ chỉ còn xuất hiện một lần trong trang “Ứng dụng”.',
    },
    open: 'app',
  },
  {
    id: 'notes-page',
    about: 'notes',
    kind: 'new',
    text: {
      en: 'Notes has a page here. What you write is saved on this Mac.',
      vi: 'Ghi chú có trang riêng ở đây. Những gì bạn viết được lưu trên máy Mac này.',
    },
    open: 'app',
  },
  {
    id: 'apps-name',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: '“All apps” is now called “Apps”.',
      vi: 'Mục “Tất cả” nay có tên là “Ứng dụng”.',
    },
    open: '/apps',
  },
  {
    id: 'contacts-page',
    about: 'contacts',
    kind: 'new',
    text: {
      en: 'Contacts has a page here. The people you add are saved on this Mac.',
      vi: 'Danh bạ có trang riêng ở đây. Những người bạn thêm được lưu trên máy Mac này.',
    },
    open: 'app',
  },
  {
    id: 'apps-no-web-button',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: '“Apps” no longer has a button to the website.',
      vi: 'Trang “Ứng dụng” không còn nút mở trang web.',
    },
    open: '/apps',
  },
  {
    id: 'chat-page',
    about: 'chat',
    kind: 'new',
    text: {
      en: 'Chat has a page here, where you can ask Lumen.',
      vi: 'Trò chuyện có trang riêng ở đây để bạn hỏi Lumen.',
    },
    open: 'app',
  },
  {
    id: 'dock-icon-chosen',
    about: 'tuturuuu',
    kind: 'fixed',
    text: {
      en: 'The Dock shows the app icon you chose.',
      vi: 'Dock hiện đúng biểu tượng ứng dụng bạn đã chọn.',
    },
    open: '/settings/appearance',
  },
  {
    id: 'window-place',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'The window opens again with the size and place it had.',
      vi: 'Cửa sổ mở lại đúng kích thước và vị trí lần trước.',
    },
  },
  {
    id: 'icon-badge',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Choose in Settings whether the app icon has a badge.',
      vi: 'Chọn trong Cài đặt có hiện huy hiệu trên biểu tượng ứng dụng hay không.',
    },
    open: '/settings/appearance',
  },
  {
    id: 'link-says-next',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'If a link can’t be opened, the page says what you can do next.',
      vi: 'Nếu không mở được một liên kết, trang sẽ cho biết bạn có thể làm gì tiếp theo.',
    },
  },
  {
    id: 'lock-only-by-you',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'App Lock turns on only when you choose it.',
      vi: 'Khóa ứng dụng chỉ bật khi bạn chọn bật.',
    },
  },
  {
    id: 'worlds-showcase',
    about: 'worlds',
    kind: 'new',
    text: {
      en: 'See the EduFest hall as its visitors do, on a computer or a phone. It’s on the page “Apps”, under Worlds.',
      vi: 'Xem hội trường EduFest như khách tham quan, trên máy tính hoặc điện thoại. Mở ở trang “Ứng dụng”, mục Worlds.',
    },
    open: 'app',
  },
  {
    id: 'storefront-by-name',
    about: 'storefront',
    kind: 'new',
    text: {
      en: 'Open any public shop on Tuturuuu by its name or link. It’s on the page “Apps”, under Storefront.',
      vi: 'Mở bất kỳ cửa hàng công khai nào trên Tuturuuu bằng tên hoặc liên kết. Mở ở trang “Ứng dụng”, mục Storefront.',
    },
    open: 'app',
  },
  {
    id: 'open-source-licences',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Settings, About now lists the open-source work in Tuturuuu with its licences. You can read it offline.',
      vi: 'Cài đặt, mục Giới thiệu nay có danh sách các phần mềm nguồn mở trong Tuturuuu kèm giấy phép. Bạn có thể đọc khi không có mạng.',
    },
    open: '/settings/about',
  },
];
