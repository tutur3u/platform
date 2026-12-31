import { EARLIER } from './earlier.ts';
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
    id: 'vision-board',
    about: 'vision',
    kind: 'new',
    channels: ['dev'],
    text: {
      en: 'Put photos, words and goals side by side on a vision board. It works without an account or internet, and your photos stay on this Mac.',
      vi: 'Đặt ảnh, lời nhắn và mục tiêu cạnh nhau trên bảng ước mơ. Không cần tài khoản hay internet, và ảnh của bạn ở lại trên máy Mac này.',
    },
    open: 'app',
  },
  {
    id: 'more-app-icons',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['canary', 'nightly', 'dev'],
    open: '/settings/appearance',
    text: {
      en: 'Choose from 25 app icons, among them the usual one of each Tuturuuu app.',
      vi: 'Chọn trong 25 biểu tượng ứng dụng, có cả biểu tượng mặc định của từng ứng dụng Tuturuuu.',
    },
  },
  {
    id: 'home-widgets',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'Choose which widgets appear on Home. Move, resize or hide them, and undo changes as you go.',
      vi: 'Chọn tiện ích hiển thị trên Trang chủ. Bạn có thể di chuyển, đổi kích thước, ẩn hoặc hoàn tác thay đổi.',
    },
  },
  {
    id: 'records-edit',
    about: 'chat',
    kind: 'new',
    channels: ['canary', 'dev'],
    text: {
      en: 'Add, edit and delete records in Lumen. Undo brings a deleted record back.',
      vi: 'Thêm, sửa và xóa bản ghi trong Lumen. Nút Hoàn tác khôi phục bản ghi vừa xóa.',
    },
  },
  {
    id: 'memories-edit',
    about: 'chat',
    kind: 'new',
    channels: ['canary', 'dev'],
    text: {
      en: 'Add, edit and delete saved memories in Lumen. You can undo a delete for a short time.',
      vi: 'Thêm, sửa và xóa ghi nhớ trong Lumen. Bạn có thể hoàn tác việc xóa trong thời gian ngắn.',
    },
  },
  {
    id: 'projects-manage',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['canary', 'dev'],
    text: {
      en: 'Create, rename, open and delete projects in Settings, and restore deleted ones.',
      vi: 'Tạo, đổi tên, mở và xóa dự án trong Cài đặt, rồi khôi phục khi cần.',
    },
  },
  {
    id: 'dock-icon-same',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary', 'nightly'],
    open: '/settings/appearance',
    text: {
      en: 'The Dock icon looks the same while the app is open and closed. The channel badge is now off; you can turn it on in Settings.',
      vi: 'Biểu tượng trên Dock giống nhau khi ứng dụng mở và đóng. Huy hiệu của kênh hiện đã tắt; bạn có thể bật lại trong Cài đặt.',
    },
  },
  {
    id: 'vision-board-canvas',
    about: 'vision',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Your vision board now fills the whole window. Move it freely with two fingers or the mouse, zoom in and out, and see everything again with one button.',
      vi: 'Bảng ước mơ nay lấp đầy cả cửa sổ. Di chuyển tự do bằng hai ngón tay hoặc chuột, phóng to, thu nhỏ và hiện lại tất cả chỉ với một nút.',
    },
    open: 'app',
  },
  {
    id: 'vision-board-corners',
    about: 'vision',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Resize things on a vision board from any corner, and move them by the handle above. The tools and the details are clearer.',
      vi: 'Đổi kích thước mọi thứ trên bảng ước mơ từ góc bất kỳ và di chuyển bằng tay nắm phía trên. Các công cụ và phần chi tiết cũng rõ ràng hơn.',
    },
    open: 'app',
  },
  {
    id: 'vision-board-heic',
    about: 'vision',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Add HEIC photos from an iPhone to a vision board. This Mac converts them itself, without the internet.',
      vi: 'Thêm ảnh HEIC từ iPhone vào bảng ước mơ. Máy Mac này tự chuyển đổi ảnh, không cần internet.',
    },
    open: 'app',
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
    id: 'learning-answers',
    about: 'chat',
    kind: 'new',
    channels: ['canary', 'dev'],
    text: {
      en: 'Let Lumen suggest what to remember from your questions. It is off until you turn it on, and you decide in Chat or Memory.',
      vi: 'Để Lumen gợi ý những điều cần nhớ từ câu hỏi của bạn. Tính năng này tắt cho đến khi bạn bật, và bạn quyết định trong Trò chuyện hoặc Ghi nhớ.',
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
    id: 'update-progress',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'A small notice shows a new version and how far it is, while you keep working. If a step fails, you see why and can try again.',
      vi: 'Một thông báo nhỏ cho biết phiên bản mới và tiến độ trong khi bạn vẫn làm việc. Nếu có bước nào lỗi, bạn sẽ thấy lý do và có thể thử lại.',
    },
  },
  {
    id: 'update-choices',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['stable', 'nightly'],
    open: '/settings/updates',
    text: {
      en: 'Choose when updates are installed: after a minute without using Tuturuuu, after asking you, or the next time you quit.',
      vi: 'Chọn thời điểm cài đặt bản cập nhật: sau một phút không dùng Tuturuuu, sau khi hỏi bạn hoặc khi bạn thoát ứng dụng.',
    },
  },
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
  ...EARLIER,
];
