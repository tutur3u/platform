import type { Change } from './entries.ts';
import { OLDEST } from './oldest.ts';

export const EARLIER: readonly Change[] = [
  {
    id: 'workspace-pages-keep-last',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Go back to a workspace’s Calendar or Tasks and what you last saw there shows at once, while the app looks for changes. The first time after you open or unlock the app, both still load from the website.',
      vi: 'Khi quay lại Lịch hoặc Công việc của một không gian làm việc, bạn thấy ngay những gì đã xem lần trước trong lúc ứng dụng tìm thay đổi. Lần đầu sau khi mở hoặc mở khóa ứng dụng, cả hai vẫn phải tải từ trang web.',
    },
  },
  {
    id: 'tasks-in-workspaces',
    about: 'tasks',
    kind: 'new',
    channels: ['canary', 'dev'],
    open: 'app',
    text: {
      en: 'Read the tasks of your workspaces in Tasks, board by board. To add or change a task there, choose “Open on the website”.',
      vi: 'Xem công việc của các không gian làm việc ngay trong Công việc, theo từng bảng. Để thêm hoặc sửa công việc ở đó, hãy chọn “Mở trên trang web”.',
    },
  },
  {
    id: 'offline-mode',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Offline mode, in the menu at your name: you stay signed in, your apps use what is on this Mac, and Tuturuuu connects to nothing until you turn it off. Mira can’t run in it yet.',
      vi: 'Chế độ ngoại tuyến, trong trình đơn ở tên của bạn: bạn vẫn đăng nhập, các ứng dụng dùng những gì có trên máy Mac này, và Tuturuuu không kết nối tới đâu cho đến khi bạn tắt chế độ này. Mira chưa chạy được trong chế độ này.',
    },
  },
  {
    id: 'workspace-pictures',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'The sidebar and its list of workspaces show each workspace’s own picture, or the Tuturuuu logo if it has none. The pictures are there offline too.',
      vi: 'Thanh bên và danh sách không gian làm việc hiện ảnh riêng của từng không gian, hoặc logo Tuturuuu nếu chưa có ảnh. Ảnh vẫn hiện khi không có mạng.',
    },
  },
  {
    id: 'habits-on-home',
    about: 'habits',
    kind: 'better',
    channels: ['canary', 'dev'],
    text: {
      en: 'Home now lists your habits by name, with today’s progress, a button to log each one and Undo. Water and Focus are left out of the list while they have their own widgets.',
      vi: 'Trang chủ nay hiện tên từng thói quen cùng tiến độ hôm nay, nút ghi nhanh và nút hoàn tác. Nước uống và Tập trung không hiện trong danh sách khi đã có tiện ích riêng.',
    },
  },
  {
    id: 'habits-done-last',
    about: 'habits',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'In Habits, what you have done that day moves to the bottom and is dimmed. A row moves only once your pointer has left the list.',
      vi: 'Trong Thói quen, việc bạn đã làm xong trong ngày chuyển xuống cuối và mờ đi. Các dòng chỉ đổi chỗ khi con trỏ đã rời danh sách.',
    },
  },
  {
    id: 'calendar-in-workspaces',
    about: 'calendar',
    kind: 'new',
    channels: ['canary', 'dev'],
    open: 'app',
    text: {
      en: 'View workspace events in Calendar in your local time. To add or change an event, choose “Open on the website”.',
      vi: 'Xem sự kiện của không gian làm việc trong Lịch theo giờ địa phương. Để thêm hoặc sửa sự kiện, hãy chọn “Mở trên trang web”.',
    },
  },
  {
    id: 'notes-in-workspaces',
    about: 'notes',
    kind: 'new',
    channels: ['canary', 'dev'],
    open: 'app',
    text: {
      en: 'Read your workspace notes and search the inbox and archive in Notes. Locked notes stay locked. To create or edit a note, choose “Open on the website”.',
      vi: 'Trong Ghi chú, bạn có thể đọc ghi chú của mình trong không gian làm việc và tìm trong hộp thư đến lẫn kho lưu trữ. Ghi chú đã khóa vẫn được khóa. Để tạo hoặc sửa ghi chú, hãy chọn “Mở trên trang web”.',
    },
  },
  {
    id: 'one-home',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary', 'dev'],
    text: {
      en: 'Home is now the same page with “Only on this Mac” and with your account: the same header, widgets and editing. Each place keeps its own layout, and what is on this Mac stays on this Mac. A widget that can’t read your account yet says so.',
      vi: 'Trang chủ nay là cùng một trang khi chọn “Chỉ trên máy này” và khi dùng tài khoản: cùng phần đầu trang, tiện ích và cách sửa. Mỗi nơi giữ bố cục riêng, và dữ liệu trên máy này vẫn ở lại trên máy. Tiện ích nào chưa đọc được tài khoản sẽ nói rõ.',
    },
  },
  {
    id: 'contacts-in-workspaces',
    about: 'contacts',
    kind: 'new',
    channels: ['canary', 'dev'],
    open: 'app',
    text: {
      en: 'In Contacts, you can view the people in your workspace. Your private contacts stay on this Mac. To manage people and invitations, choose “Open on the website”.',
      vi: 'Trong Danh bạ, bạn có thể xem danh sách mọi người trong không gian làm việc. Danh bạ riêng vẫn ở trên máy Mac này. Để quản lý mọi người và lời mời, hãy chọn “Mở trên trang web”.',
    },
  },
  {
    id: 'profile-menu-beside-sidebar',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'The menu at your name opens beside the sidebar instead of over it.',
      vi: 'Trình đơn ở tên của bạn nay mở bên cạnh thanh bên, không che thanh bên nữa.',
    },
  },
  {
    id: 'name-and-picture-kept',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'Your name and picture show as soon as Tuturuuu opens, offline too.',
      vi: 'Tên và ảnh của bạn hiện ngay khi mở Tuturuuu, cả khi không có mạng.',
    },
  },
  {
    id: 'dock-icon-after-update',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['canary', 'nightly', 'dev'],
    text: {
      en: 'While Tuturuuu is open, the Dock shows its current icon, also after an update that brings a new one.',
      vi: 'Khi Tuturuuu đang mở, Dock hiện biểu tượng hiện tại của ứng dụng, kể cả sau bản cập nhật có biểu tượng mới.',
    },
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
    id: 'profile-menu-short',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'The menu at your name is short: Profile, Notifications, What’s new and Settings. A mark shows when there is something new. Your plan, your accounts and signing out are in Settings.',
      vi: 'Trình đơn ở tên của bạn nay gọn hơn: Hồ sơ, Thông báo, Có gì mới và Cài đặt. Một dấu nhỏ cho biết khi có điều mới. Gói, tài khoản và đăng xuất nằm trong Cài đặt.',
    },
    open: '/settings/account-security',
  },
  {
    id: 'folded-sidebar-place-icon',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'The folded sidebar shows where your apps open with only a small picture or icon. Point at it to see the name. Its edge meets the title bar in a square corner.',
      vi: 'Khi thu gọn, thanh bên chỉ dùng một ảnh nhỏ hoặc biểu tượng để cho biết ứng dụng mở ở đâu. Đưa con trỏ đến đó để xem tên. Cạnh của thanh bên gặp thanh tiêu đề ở một góc vuông.',
    },
  },
  {
    id: 'unread-number-right',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'The number of unread notifications beside your name is right without opening the menu, also with “Only on this Mac”. For that, the app asks your account for your notifications.',
      vi: 'Số thông báo chưa đọc cạnh tên bạn nay luôn đúng mà không cần mở trình đơn, kể cả khi chọn “Chỉ trên máy này”. Để có số này, ứng dụng hỏi tài khoản về thông báo của bạn.',
    },
  },
  {
    id: 'home-drawn-widgets',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['canary', 'dev'],
    text: {
      en: 'Home on this Mac has five new widgets: a ring for today’s tasks, your finished tasks over the last 7 days, a 12-week activity map, a timeline of today and the next 7 days. Choose Edit Home, then Add widgets.',
      vi: 'Trang chủ trên máy Mac này có năm tiện ích mới: vòng tròn việc hôm nay, việc đã xong trong 7 ngày qua, bản đồ hoạt động 12 tuần, dòng thời gian hôm nay và 7 ngày tới. Chọn Sửa Trang chủ, rồi Thêm tiện ích.',
    },
  },
  {
    id: 'vision-board',
    about: 'vision',
    kind: 'new',
    text: {
      en: 'Put photos, words and goals side by side on a vision board. It works without an account or internet, and your photos stay on this Mac.',
      vi: 'Đặt ảnh, lời nhắn và mục tiêu cạnh nhau trên bảng ước mơ. Không cần tài khoản hay internet, và ảnh của bạn ở lại trên máy Mac này.',
    },
    open: 'app',
  },
  {
    id: 'vision-board-canvas',
    about: 'vision',
    kind: 'better',
    text: {
      en: 'Your vision board now fills the whole window. Move it freely with two fingers or the mouse, zoom in and out, and see everything again with one button.',
      vi: 'Bảng ước mơ nay lấp đầy cả cửa sổ. Di chuyển tự do bằng hai ngón tay hoặc chuột, phóng to, thu nhỏ và hiện lại tất cả chỉ với một nút.',
    },
    open: 'app',
  },
  {
    id: 'vision-board-heic',
    about: 'vision',
    kind: 'better',
    text: {
      en: 'Add HEIC photos from an iPhone to a vision board. This Mac converts them itself, without the internet.',
      vi: 'Thêm ảnh HEIC từ iPhone vào bảng ước mơ. Máy Mac này tự chuyển đổi ảnh, không cần internet.',
    },
    open: 'app',
  },
  {
    id: 'chat-quote-selected-words',
    about: 'chat',
    kind: 'new',
    text: {
      en: 'Select words in a message in Chat and press Quote to add them to your draft. Nothing is sent until you send it.',
      vi: 'Chọn một đoạn trong tin nhắn ở Trò chuyện rồi nhấn Trích dẫn để thêm vào bản nháp. Không có gì được gửi cho đến khi bạn nhấn Gửi.',
    },
    open: 'app',
  },
  {
    id: 'track-local-pomodoro',
    about: 'track',
    kind: 'new',
    open: 'app',
    text: {
      en: 'Use Track on this Mac without an account. Start a stopwatch or Pomodoro, add time by hand and optionally log focus blocks to Habits.',
      vi: 'Dùng Track trên máy Mac này mà không cần tài khoản. Bấm giờ, dùng Pomodoro, thêm thời gian thủ công hoặc ghi phiên tập trung vào Thói quen.',
    },
  },
  {
    id: 'local-engine-on-demand',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'The local engine starts automatically when you open a feature that needs it. You can use the rest of the app without starting it.',
      vi: 'Bộ máy xử lý trên máy tự khởi động khi bạn mở tính năng cần đến nó. Bạn vẫn có thể dùng các phần khác của ứng dụng mà không cần khởi động bộ máy này.',
    },
  },
  {
    id: 'about-build-time',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'Settings › Updates shows how long ago your version was built, with the exact time next to it. It also says how your version gets its updates.',
      vi: 'Cài đặt › Cập nhật cho biết phiên bản của bạn được dựng cách đây bao lâu, kèm thời điểm chính xác. Mục này cũng cho biết phiên bản của bạn được cập nhật bằng cách nào.',
    },
    open: '/settings/updates',
  },
  {
    id: 'sidebar-hints-sweep',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Sidebar hints appear sooner and follow your pointer between buttons.',
      vi: 'Chú thích trên thanh bên hiện nhanh hơn và theo con trỏ khi bạn di chuyển giữa các nút.',
    },
  },
  {
    id: 'sidebar-drag-fold',
    about: 'tuturuuu',
    kind: 'new',
    text: {
      en: 'Drag the sidebar edge to the left to fold it, or press Escape to cancel.',
      vi: 'Kéo mép thanh bên sang trái để thu gọn hoặc nhấn Escape để hủy.',
    },
  },
  {
    id: 'folded-sidebar-title-row',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'When the sidebar is folded, its divider starts below the window buttons.',
      vi: 'Khi thu gọn thanh bên, đường phân cách bắt đầu bên dưới các nút cửa sổ.',
    },
  },
  {
    id: 'folded-sidebar-web-title',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Pages without a title bar have a separate row for the sidebar button and page title.',
      vi: 'Các trang không có thanh tiêu đề có một hàng riêng cho nút mở thanh bên và tiêu đề trang.',
    },
  },
  {
    id: 'sidebar-folded-narrower',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'The folded sidebar is narrower, so the page has more room.',
      vi: 'Thanh bên khi thu gọn nay hẹp hơn, nên trang có thêm chỗ.',
    },
  },
  {
    id: 'sidebar-picker-search-row',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'The workspace picker and the search button now share one row in the open sidebar.',
      vi: 'Khi thanh bên mở, phần chọn không gian làm việc và nút tìm kiếm nay nằm trên cùng một hàng.',
    },
  },
  {
    id: 'home-without-task-trash',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Home no longer has a trash button. Deleted tasks are still in the trash of Tasks.',
      vi: 'Trang chủ không còn nút thùng rác. Công việc đã xóa vẫn nằm trong thùng rác của Công việc.',
    },
  },
  {
    id: 'sidebar-button-returns',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'If the button beside the page title crashes, you can still open the folded sidebar. The button then shows in the sidebar itself.',
      vi: 'Nếu nút cạnh tiêu đề trang gặp sự cố, bạn vẫn mở được thanh bên đã thu gọn. Khi đó nút hiện ngay trong thanh bên.',
    },
  },
  {
    id: 'sidebar-button-top',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'The button that folds the sidebar is now at the right end of its top row. While the sidebar is folded, you find it beside the title of the page.',
      vi: 'Nút thu gọn thanh bên nay nằm ở cuối bên phải của hàng trên cùng. Khi thanh bên đã thu gọn, nút này nằm cạnh tiêu đề trang.',
    },
  },
  {
    id: 'sidebar-picker-above-line',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'In the sidebar, the workspace picker and search are now together at the top. A line separates them from your apps.',
      vi: 'Trong thanh bên, phần chọn không gian làm việc và nút tìm kiếm nay nằm cùng nhau ở trên cùng, có đường kẻ ngăn với các ứng dụng.',
    },
  },
  {
    id: 'sidebar-hints-theme',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Point at a button in the sidebar to see its name. The hint now uses the colors of your theme and stays inside the window.',
      vi: 'Trỏ vào một nút ở thanh bên để xem tên. Chú thích nay dùng màu của giao diện bạn chọn và luôn nằm trong cửa sổ.',
    },
  },
  {
    id: 'subtasks-this-mac',
    about: 'tasks',
    kind: 'new',
    text: {
      en: 'Tasks on this Mac can have subtasks. Open a task to add them, tick them there or in the list, and fold them away. After the first subtask, older versions of Tuturuuu can’t open this planner any more.',
      vi: 'Công việc trên máy Mac này nay có thể có việc con. Mở một công việc để thêm, đánh dấu xong tại đó hoặc trong danh sách, và thu gọn khi cần. Sau khi thêm việc con đầu tiên, các phiên bản Tuturuuu cũ hơn không thể mở sổ kế hoạch này nữa.',
    },
  },
  {
    id: 'subtasks-move',
    about: 'tasks',
    kind: 'new',
    channels: ['dev'],
    text: {
      en: 'Put a task below another one, make a subtask a task of its own, or add a task you already have. A new task can go below another one right away, and search and Home show what a subtask belongs to.',
      vi: 'Đặt một công việc vào công việc khác, tách việc con thành công việc riêng, hoặc thêm một công việc có sẵn. Công việc mới có thể thuộc một công việc khác ngay từ đầu; phần tìm kiếm và Trang chủ cho biết việc con thuộc công việc nào.',
    },
  },
  {
    id: 'add-task-keeps-keyboard',
    about: 'tasks',
    kind: 'fixed',
    text: {
      en: 'After you add a task with Enter, you can type the next one right away.',
      vi: 'Sau khi thêm công việc bằng phím Enter, bạn có thể gõ ngay việc tiếp theo.',
    },
  },
  {
    id: 'habits-dialogs',
    about: 'habits',
    kind: 'better',
    text: {
      en: 'Select a habit or a day in Habits to log an amount, correct a total or check in with your mood in a dialog.',
      vi: 'Chọn một thói quen hoặc một ngày trong Thói quen để ghi thêm, sửa tổng số hoặc ghi tâm trạng trong hộp thoại.',
    },
  },
  {
    id: 'habits-earlier-days',
    about: 'habits',
    kind: 'new',
    text: {
      en: 'Fill in any earlier day in Habits from the week, a date or the monthly history. Streaks and points update with it.',
      vi: 'Ghi bù cho bất kỳ ngày nào trước đó trong Thói quen từ tuần, ngày đã chọn hoặc lịch sử theo tháng. Chuỗi ngày và điểm sẽ cập nhật theo.',
    },
  },
  {
    id: 'habits-today',
    about: 'habits',
    kind: 'better',
    text: {
      en: 'Habits starts with today: how much is done, what comes next, and amounts such as 7 h instead of 420 min.',
      vi: 'Thói quen bắt đầu với hôm nay: đã xong bao nhiêu, việc tiếp theo là gì, và số lượng dễ đọc như 7 giờ thay vì 420 phút.',
    },
  },
  {
    id: 'habits-garden',
    about: 'habits',
    kind: 'new',
    text: {
      en: 'Each habit grows its own plant in the Habits garden, up to 12 at a time, and new levels add things such as a tree, a pond and lanterns. You can hide the garden.',
      vi: 'Mỗi thói quen có một cây riêng trong khu vườn Thói quen, tối đa 12 cây cùng lúc, và mỗi cấp mới thêm những thứ như cây bóng mát, ao nhỏ và đèn lồng. Bạn có thể ẩn khu vườn.',
    },
  },
  {
    id: 'habits-weekly-goals',
    about: 'habits',
    kind: 'new',
    text: {
      en: 'Habits now has weekly goals worth 20 points each. Weeks you already completed count too, so your points may go up once.',
      vi: 'Thói quen có thêm mục tiêu tuần, mỗi mục tiêu được 20 điểm. Những tuần bạn đã đạt cũng được tính, nên điểm có thể tăng một lần.',
    },
  },
  {
    id: 'habits-edit',
    about: 'habits',
    kind: 'new',
    text: {
      en: 'Edit any habit: its name, days per week, days off and, for amounts and times, its daily goal and what one press of + adds. Earlier days keep the goal they had.',
      vi: 'Sửa bất kỳ thói quen nào: tên, số ngày mỗi tuần, ngày nghỉ và, với thói quen tính theo số lượng hoặc thời gian, mục tiêu ngày và lượng cộng mỗi lần bấm nút +. Các ngày trước giữ nguyên mục tiêu cũ.',
    },
  },
  {
    id: 'habits-archive',
    about: 'habits',
    kind: 'new',
    text: {
      en: 'Archive a habit you no longer need and restore it later with its whole history.',
      vi: 'Lưu trữ thói quen bạn không còn cần và khôi phục sau này cùng toàn bộ lịch sử.',
    },
  },
  {
    id: 'habits-on-this-mac',
    about: 'habits',
    kind: 'fixed',
    text: {
      en: 'Habits you made without an account stay in view after you sign in. Choose “Only on this Mac” in the sidebar to find them. Your account keeps a list of its own, and Habits tells you when the other list has something.',
      vi: 'Thói quen bạn tạo khi chưa có tài khoản vẫn hiển thị sau khi đăng nhập. Chọn “Chỉ trên máy này” ở thanh bên để xem. Tài khoản của bạn có danh sách riêng, và Thói quen cho bạn biết khi danh sách kia có dữ liệu.',
    },
  },
  {
    id: 'habits-timer-kept',
    about: 'habits',
    kind: 'fixed',
    text: {
      en: 'Habits asks before it discards a running timer, and you can enter the time yourself. Undo takes back a timer that ran past midnight as a whole.',
      vi: 'Thói quen hỏi lại trước khi bỏ bộ đếm giờ đang chạy, và bạn có thể tự nhập thời gian. Hoàn tác sẽ bỏ trọn vẹn lần bấm giờ kéo dài qua nửa đêm.',
    },
  },
  {
    id: 'built-in-chat-skills',
    about: 'chat',
    kind: 'new',
    open: '/settings/skills',
    text: {
      en: 'Choose which built-in skills appear in Chat in Settings → Skills. Preview the instructions and add them to your draft to edit before sending.',
      vi: 'Chọn kỹ năng có sẵn cho Trò chuyện trong Cài đặt → Kỹ năng. Xem trước hướng dẫn rồi thêm vào bản nháp để chỉnh sửa trước khi gửi.',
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
  ...OLDEST,
];
