import type { Change } from './entries.ts';

/**
 * What is new, better or fixed, for the page "What's new". Whoever makes a
 * change that people can see adds it here in the same commit, at the top if it
 * matters most. Everything here is public. A build shows the changes that no
 * earlier build of its channel had, so an old one can go once every channel
 * has it. The first five show at once: at most two of them about one topic.
 */
export const CHANGES: readonly Change[] = [
  {
    id: 'local-search-open',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Open a task, event or note on this Mac directly from search results.',
      vi: 'Mở công việc, sự kiện hoặc ghi chú trên máy Mac này ngay từ kết quả tìm kiếm.',
    },
  },
  {
    id: 'local-lists-side',
    about: 'tasks',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Choose a task list in the sidebar. In Calendar, the sidebar shows the next seven days.',
      vi: 'Chọn danh sách công việc ở thanh bên. Trong Lịch, thanh bên hiển thị bảy ngày tới.',
    },
  },
  {
    id: 'local-long-text',
    about: 'forms',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'Forms, Contacts and CMS warn you when text is too long and keep it for you to edit.',
      vi: 'Biểu mẫu, Danh bạ và CMS sẽ báo khi nội dung quá dài và giữ lại để bạn chỉnh sửa.',
    },
  },
  {
    id: 'graph-history-picture',
    about: 'chat',
    kind: 'new',
    channels: ['canary'],
    text: {
      en: 'See how the graph looked earlier, explore links between datasets or save a picture.',
      vi: 'Xem lại đồ thị ở thời điểm trước, tìm hiểu liên kết giữa các tập dữ liệu hoặc lưu ảnh.',
    },
  },
  {
    id: 'profile-public-settings',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Open public profile settings or find upgrade options in the account menu.',
      vi: 'Mở phần cài đặt hồ sơ công khai hoặc tìm các lựa chọn nâng cấp trong trình đơn tài khoản.',
    },
  },
  {
    id: 'tools-cms-sidebar',
    about: 'tools',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Switch tools and browse CMS pages from the window sidebar.',
      vi: 'Đổi công cụ và duyệt các trang CMS từ thanh bên của cửa sổ.',
    },
  },
  {
    id: 'local-drafts-late',
    about: 'notes',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'Edits you make while a note is being saved stay in the editor.',
      vi: 'Nội dung bạn nhập trong lúc lưu ghi chú vẫn còn trong trình soạn thảo.',
    },
  },
  {
    id: 'lumen-in-apps',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Pin Lumen and team Chat separately. Switch between Chat, Records, Graph and Memory in Lumen’s sidebar.',
      vi: 'Ghim riêng Lumen và Trò chuyện nhóm. Chuyển giữa Trò chuyện, Bản ghi, Đồ thị và Ghi nhớ trên thanh bên của Lumen.',
    },
  },
  {
    id: 'home-dismiss-sign-in',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Dismiss the sign-in reminder on Home once. You can still sign in from the sidebar.',
      vi: 'Chỉ cần đóng lời nhắc đăng nhập trên Trang chủ một lần. Bạn vẫn có thể đăng nhập từ thanh bên.',
    },
  },
  {
    id: 'docs-contacts-sidebar',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'On this Mac, browse documents and contacts in the sidebar.',
      vi: 'Trên máy Mac này, bạn có thể xem danh sách tài liệu và liên hệ ở thanh bên.',
    },
  },
  {
    id: 'docs-markdown-files',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['canary'],
    text: {
      en: 'Paste Markdown into Docs to format it, or save a document as Markdown. Docs warns you if the file would leave anything out.',
      vi: 'Dán Markdown vào Docs để định dạng văn bản hoặc lưu tài liệu dưới dạng Markdown. Docs sẽ báo nếu có nội dung không thể lưu vào tệp.',
    },
  },
  {
    id: 'keep-long-drafts',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'Tasks and Calendar now keep overlong text on screen so you can shorten it or discard your changes.',
      vi: 'Khi văn bản quá dài, Tasks và Calendar giữ nguyên nội dung trên màn hình để bạn rút ngắn hoặc bỏ thay đổi.',
    },
  },
  {
    id: 'contact-cms-results',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Open a contact or a CMS entry directly from search results.',
      vi: 'Mở liên hệ hoặc mục trong CMS ngay từ kết quả tìm kiếm.',
    },
  },
  {
    id: 'worlds-edufest',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Find the EduFest hall inside Worlds on this Mac.',
      vi: 'Trên máy Mac này, bạn có thể vào hội trường EduFest từ Worlds.',
    },
  },
  {
    id: 'tools-qr-logo',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'Tools checks QR code colours and logos, explains weak passwords and keeps your place when you use the keyboard.',
      vi: 'Tools kiểm tra màu sắc và biểu trưng của mã QR, giải thích vì sao mật khẩu yếu và giữ vị trí chọn khi bạn dùng bàn phím.',
    },
  },
  {
    id: 'chat-unlock-refresh',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'Chat checks for new replies again after you unlock the app.',
      vi: 'Chat kiểm tra lại câu trả lời mới sau khi bạn mở khóa ứng dụng.',
    },
  },
  {
    id: 'quiet-update-quit',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'If Chat is still writing, an update leaves the app open. When you quit yourself, you can choose whether to wait.',
      vi: 'Nếu Chat vẫn đang viết, ứng dụng sẽ tiếp tục mở khi có yêu cầu thoát để cập nhật. Khi tự thoát, bạn có thể chọn chờ hoặc dừng câu trả lời.',
    },
  },
  {
    id: 'office-lists-in-sidebar',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'On this Mac, the lists of Forms, Sheets, Slides and Whiteboards are now in the sidebar, not in a second column beside the page.',
      vi: 'Trên máy Mac này, danh sách của Forms, Sheets, Slides và Whiteboards nay nằm ở thanh bên, không còn là một cột riêng cạnh trang.',
    },
  },
  {
    id: 'models-and-keys-back',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'The settings for AI models are back, now in Settings. There you choose the model for new chats. What you choose for Chat changes nothing for work that Lumen does by itself.',
      vi: 'Cài đặt mô hình AI đã trở lại, nay nằm trong Cài đặt. Tại đó, bạn chọn mô hình cho cuộc trò chuyện mới. Lựa chọn cho Trò chuyện không thay đổi các việc mà Lumen tự làm.',
    },
    open: '/settings/models',
  },
  {
    id: 'home-overdue-first',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: '“New Home”, an experiment you can turn on in Settings, under Labs, now lists overdue tasks before the others and shows the titles of up to three recent chats.',
      vi: '“Trang chủ mới”, một thử nghiệm bạn có thể bật trong Cài đặt, mục Thử nghiệm, nay hiện công việc quá hạn trước các công việc khác và hiện tiêu đề của tối đa ba cuộc trò chuyện gần đây.',
    },
    open: '/settings/labs',
  },
  {
    id: 'closing-says-unknown',
    about: 'chat',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'If Chat doesn’t respond when you close the app, the question now says so. Before, it said that Chat was still writing an answer.',
      vi: 'Nếu Trò chuyện không phản hồi khi bạn đóng ứng dụng, câu hỏi nay nói rõ điều đó. Trước đây, câu hỏi báo rằng Trò chuyện vẫn đang viết câu trả lời.',
    },
  },
  {
    id: 'lock-options-when-on',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'In Settings, the options of the app lock now show only while “Lock Tuturuuu” is on.',
      vi: 'Trong Cài đặt, các tùy chọn khóa ứng dụng nay chỉ hiện khi bạn bật “Khóa Tuturuuu”.',
    },
    open: '/settings/privacy',
  },
  {
    id: 'about-versions',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: '“About” in the menu now opens in Settings. It shows which versions the app is made of, and you can copy them.',
      vi: 'Mục “Giới thiệu” trong menu nay mở trong Cài đặt. Tại đó, bạn xem được ứng dụng gồm những phiên bản nào và có thể sao chép.',
    },
    open: '/settings/about',
  },
  {
    id: 'home-now-and-next',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: '“New Home”, an experiment you can turn on in Settings, under Labs, now shows what’s on, what’s next and which tasks are overdue. It moves less while your calendar, tasks and recent chats load.',
      vi: '“Trang chủ mới”, một thử nghiệm bạn có thể bật trong Cài đặt, mục Thử nghiệm, nay cho biết sự kiện đang diễn ra, sự kiện tiếp theo và công việc quá hạn. Nội dung ít xê dịch hơn khi tải lịch, công việc và các cuộc trò chuyện gần đây.',
    },
    open: '/settings/labs',
  },
  {
    id: 'apps-say-what-for',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'The page “Apps” now says in a few words what each app is for, and whether it works offline.',
      vi: 'Trang “Ứng dụng” nay cho biết ngắn gọn mỗi ứng dụng dùng để làm gì và có dùng được khi không có mạng hay không.',
    },
    open: '/apps',
  },
  {
    id: 'meet-share-in-browser',
    about: 'meet',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Sharing your screen in a Meet call needs your browser. When you try it here, you can now open the same call there.',
      vi: 'Để chia sẻ màn hình trong cuộc gọi Meet, bạn cần dùng trình duyệt. Khi thử chia sẻ ở đây, bạn nay có thể mở đúng cuộc gọi đó trong trình duyệt.',
    },
  },
  {
    id: 'chat-says-why-after-web',
    about: 'chat',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'If Chat can’t use a provider because the project used web search, it now says so and tells you what you can choose instead.',
      vi: 'Nếu Trò chuyện không dùng được một nhà cung cấp vì dự án đã dùng tìm kiếm web, ứng dụng nay cho biết lý do và bạn có thể chọn gì thay thế.',
    },
    open: 'app',
  },
  {
    id: 'whats-new-scan',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: '“What’s new” is easier to read, with larger pictures and clear lists.',
      vi: 'Trang “Có gì mới” nay dễ đọc hơn, với hình lớn và danh sách rõ ràng.',
    },
  },
  {
    id: 'licences-search',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'You can now search the open-source licences in Settings, About, and copy their text.',
      vi: 'Bạn nay có thể tìm trong các giấy phép nguồn mở ở Cài đặt, mục Giới thiệu, và sao chép nội dung.',
    },
    open: '/settings/about',
  },
  {
    id: 'chat-own-start',
    about: 'chat',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Chat now opens on its own, with the chats saved on this Mac. Its list in the sidebar has only been tried here so far, not yet with a signed-in account. Records, the graph and memory are pages beside it, for reading so far. Lumen’s own page is gone for now, and with it these parts: editing, import, usage and history, libraries, voice, and the settings for models and keys. They come back in the next updates. Until then, Autopilot and other work that Lumen does by itself is paused. So recordings and the trash are kept longer than usual, and files that could not be read are not tried again. Your data is kept.',
      vi: 'Trò chuyện nay tự mở, với các cuộc trò chuyện đã lưu trên máy Mac này. Danh sách ở thanh bên mới chỉ được thử tại đây, chưa thử với tài khoản đã đăng nhập. Bản ghi, đồ thị và ghi nhớ là các trang ở bên cạnh, hiện chỉ để xem. Trang riêng của Lumen tạm thời không còn, cùng với các phần sau: chỉnh sửa, nhập dữ liệu, mức sử dụng và lịch sử, thư viện, giọng nói, cài đặt mô hình và khóa. Các phần này sẽ trở lại trong những bản cập nhật tới. Cho đến lúc đó, Tự động và các việc khác mà Lumen tự làm đều tạm dừng. Vì vậy, bản ghi âm và thùng rác được giữ lâu hơn thường lệ, và những tệp chưa đọc được sẽ không được thử lại. Dữ liệu của bạn vẫn được giữ nguyên.',
    },
    open: 'app',
  },
  {
    id: 'chat-web-sources',
    about: 'chat',
    kind: 'new',
    channels: ['canary'],
    text: {
      en: 'Answers in Chat now show the web pages they used, and you can open them.',
      vi: 'Câu trả lời trong Trò chuyện nay hiện các trang web đã dùng, và bạn có thể mở chúng.',
    },
    open: 'app',
  },
  {
    id: 'apps-once',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'The page “Apps” no longer shows the same app twice. If an app still has entries on this Mac, “Also on this Mac” below it opens them.',
      vi: 'Trang “Ứng dụng” không còn hiện một ứng dụng hai lần. Nếu ứng dụng nào còn mục lưu trên máy này, hãy bấm “Có cả trên máy này” ở bên dưới để mở.',
    },
    open: '/apps',
  },
  {
    id: 'no-focus-rings',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'Buttons, lists and fields no longer get a ring around them. With the keyboard, a quiet change of colour shows where you are.',
      vi: 'Nút, danh sách và ô nhập không còn viền bao quanh. Khi dùng bàn phím, màu nền đổi nhẹ để cho biết bạn đang ở đâu.',
    },
  },
  {
    id: 'six-apps-to-try',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['canary'],
    headline: { en: 'Six apps to try', vi: 'Sáu ứng dụng để dùng thử' },
    text: {
      en: 'Docs, Sheets, Slides, Whiteboards, Forms and CMS have pages here, and save on this Mac. They’re only for trying out so far: please use made-up entries, and don’t rely on them as a backup.',
      vi: 'Tài liệu, Bảng tính, Trình chiếu, Bảng trắng, Biểu mẫu và CMS có trang riêng ở đây và lưu trên máy Mac này. Hiện các ứng dụng này chỉ để dùng thử, nên hãy nhập nội dung tự nghĩ ra và đừng xem đây là nơi sao lưu.',
    },
    picture: 'six-apps',
    shows: {
      en: 'The page “Apps” with the apps that open on this Mac',
      vi: 'Trang “Ứng dụng” với các ứng dụng mở ngay trên máy này',
    },
    open: '/apps',
  },
  {
    id: 'first-click-opens',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'If you click an app in the sidebar right after the start, it now opens as soon as it’s ready.',
      vi: 'Nếu bạn bấm vào một ứng dụng ở thanh bên ngay sau khi khởi động, ứng dụng đó sẽ mở khi đã sẵn sàng.',
    },
  },
  {
    id: 'one-settings',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'When you open Settings, Lumen’s own settings close. They stay open if something you typed there isn’t saved yet.',
      vi: 'Khi bạn mở Cài đặt, phần cài đặt riêng của Lumen sẽ đóng lại. Phần đó vẫn mở nếu bạn đã nhập nội dung ở đó mà chưa lưu.',
    },
  },
  {
    id: 'sheets-vietnamese-over-cell',
    about: 'sheets',
    kind: 'fixed',
    channels: ['canary'],
    text: {
      en: 'In Sheets, you can type Vietnamese straight over a chosen cell. If a first letter still comes out wrong, press Enter before you type.',
      vi: 'Trong Bảng tính, bạn có thể gõ tiếng Việt ngay vào ô đã chọn. Nếu chữ cái đầu vẫn sai dấu, hãy nhấn Enter trước khi gõ.',
    },
  },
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
