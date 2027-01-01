import { EARLIER } from './earlier.ts';
import type { Change } from './entries.ts';

/**
 * What is new, better or fixed, for the page "What's new". Whoever makes a
 * change that people can see adds it here in the same commit, at the top if it
 * matters most. Everything here is public. A build shows the changes that no
 * earlier build of its channel had, so an old one can go once every channel
 * has it. The page puts the changes of one app together, in this order.
 */
export const CHANGES: readonly Change[] = [
  {
    id: 'says-it-was-updated',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'After an update, a small notice names the new version and leads to what’s new. What’s new no longer opens over your work.',
      vi: 'Sau khi cập nhật, một thông báo nhỏ cho biết phiên bản mới và dẫn đến mục Có gì mới. Mục Có gì mới không còn tự mở đè lên việc bạn đang làm.',
    },
    open: '/settings/whats-new',
  },
  {
    id: 'icons-without-signs',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'Each version of Tuturuuu has an icon of its own. A sign for the version shows only if you turn it on.',
      vi: 'Mỗi phiên bản Tuturuuu có biểu tượng riêng. Nhãn phiên bản chỉ hiện khi bạn bật.',
    },
    open: '/settings/appearance',
  },
  {
    id: 'lock-after-a-day',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'App Lock can wait up to 24 hours, or any time you type. It still locks at once when your Mac sleeps or its screen is locked.',
      vi: 'Khóa ứng dụng có thể chờ tối đa 24 giờ, hoặc bất kỳ khoảng thời gian nào bạn nhập. Ứng dụng vẫn khóa ngay khi máy Mac ngủ hoặc khóa màn hình.',
    },
    open: '/settings/privacy',
  },
  {
    id: 'one-app-after-a-switch',
    about: 'tuturuuu',
    kind: 'better',
    text: {
      en: 'After you open another version of Tuturuuu from Settings, the one you came from quits by itself. It waits until nothing is running or unsaved, and stays if you go back to it.',
      vi: 'Sau khi bạn mở một phiên bản Tuturuuu khác từ Cài đặt, phiên bản trước đó sẽ tự thoát. Ứng dụng chờ đến khi không còn việc đang chạy hoặc chưa lưu, và vẫn mở nếu bạn quay lại.',
    },
  },
  {
    id: 'mira-messages',
    about: 'chat',
    kind: 'better',
    channels: ['canary', 'dev'],
    open: 'app',
    text: {
      en: 'Mira chats like a messenger now, and answers everyday messages much sooner. Each message says whether it was delivered and read, and your records are searched only when a question needs them.',
      vi: 'Mira giờ trò chuyện như một ứng dụng nhắn tin và trả lời các tin nhắn thường ngày nhanh hơn nhiều. Mỗi tin nhắn cho biết đã gửi và đã đọc hay chưa, và bản ghi của bạn chỉ được tìm khi câu hỏi cần đến.',
    },
  },
  {
    id: 'val-in-saved-chats',
    about: 'chat',
    kind: 'better',
    channels: ['dev'],
    open: 'app',
    text: {
      en: 'RMIT Val answers in your normal chats now, and its answers are saved there. Val only gets what was asked of Val, and no files.',
      vi: 'RMIT Val giờ trả lời trong các cuộc trò chuyện thông thường và câu trả lời được lưu tại đó. Val chỉ nhận những gì bạn đã hỏi Val và không nhận tệp.',
    },
  },
  {
    id: 'val-not-in-chat',
    about: 'chat',
    kind: 'better',
    channels: ['canary'],
    text: {
      en: 'RMIT Val is not available in Chat for now.',
      vi: 'Hiện chưa dùng được RMIT Val trong Trò chuyện.',
    },
  },
  {
    id: 'mira-message-box',
    about: 'chat',
    kind: 'new',
    channels: ['canary', 'dev'],
    open: 'app',
    text: {
      en: 'The message box is new. Pick a model from one list you can search, your own on this Mac first. Add up to five files, and see what the model can use and who gets them before you send.',
      vi: 'Ô nhập tin nhắn mới. Chọn mô hình trong một danh sách tìm kiếm được, các mô hình trên máy Mac này đứng trước. Thêm tối đa năm tệp và xem mô hình dùng được gì, ai nhận tệp trước khi gửi.',
    },
  },
  {
    id: 'models-on-this-mac',
    about: 'lumen',
    kind: 'new',
    channels: ['canary', 'dev'],
    open: '/settings/models',
    text: {
      en: 'Settings, Models shows every model on this Mac with its size and whether it fits. Download, pause, load or delete models there, and choose one for each task.',
      vi: 'Cài đặt, Mô hình cho thấy mọi mô hình trên máy Mac này, kích thước và mức phù hợp. Bạn có thể tải về, tạm dừng, nạp hoặc xóa mô hình và chọn mô hình cho từng việc.',
    },
  },
  {
    id: 'background-work-your-choice',
    about: 'lumen',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/models',
    text: {
      en: 'Lumen can look for connections in the background again. It is off until you turn it on, and stops while the app is locked or offline.',
      vi: 'Lumen lại có thể tìm các liên kết trong nền. Tính năng này tắt cho đến khi bạn bật và dừng khi ứng dụng bị khóa hoặc ngoại tuyến.',
    },
  },
  {
    id: 'keys-in-one-list',
    about: 'lumen',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/api-keys',
    text: {
      en: 'All your API keys are in one short list, RMIT Val included. The window for a key looks like the rest of the app, and its models load by themselves after you save.',
      vi: 'Mọi khóa API nằm trong một danh sách ngắn, kể cả RMIT Val. Cửa sổ nhập khóa đồng bộ với giao diện ứng dụng và các mô hình tự tải sau khi bạn lưu.',
    },
  },
  {
    id: 'folded-sidebar-one-way-to-apps',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary', 'dev'],
    text: {
      en: 'The folded sidebar no longer has an extra Apps button. The back arrow and search still lead to all apps.',
      vi: 'Thanh bên thu gọn không còn nút Ứng dụng thừa. Mũi tên quay lại và tìm kiếm vẫn dẫn đến mọi ứng dụng.',
    },
  },
  {
    id: 'engine-ready-early',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary', 'dev'],
    text: {
      en: 'The local engine gets ready right after the window opens, so Settings and Chat no longer wait for it.',
      vi: 'Bộ máy xử lý trên máy sẵn sàng ngay sau khi cửa sổ mở, nên Cài đặt và Trò chuyện không còn phải chờ.',
    },
  },
  {
    id: 'val-key-typing',
    about: 'lumen',
    kind: 'fixed',
    channels: ['dev'],
    open: '/settings/api-keys',
    text: {
      en: 'You can type and paste in the window for your RMIT Val key again. Return saves and Escape cancels.',
      vi: 'Bạn lại gõ và dán được trong cửa sổ nhập khóa RMIT Val. Nhấn Return để lưu và Escape để hủy.',
    },
  },
  {
    id: 'val-key-saves',
    about: 'lumen',
    kind: 'fixed',
    channels: ['dev'],
    open: '/settings/api-keys',
    text: {
      en: 'Adding your RMIT Val key works on Macs where Time Machine answers slowly. If a key can’t be saved, the app now says which step failed.',
      vi: 'Bạn thêm được khóa RMIT Val cả trên máy Mac mà Time Machine trả lời chậm. Nếu không lưu được khóa, ứng dụng cho biết bước nào không thành công.',
    },
  },
  {
    id: 'chat-details-stay',
    about: 'lumen',
    kind: 'fixed',
    channels: ['canary', 'dev'],
    open: '/settings/chat-display',
    text: {
      en: '“Show thinking and tool details” stays as you set it after a restart, an update or a change of account.',
      vi: '“Hiện chi tiết suy nghĩ và công cụ” giữ nguyên như bạn đã chọn sau khi khởi động lại, cập nhật hoặc đổi tài khoản.',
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
    id: 'mira-stage-placeholder',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/labs',
    text: {
      en: 'Try Mira’s 3D cat in the chat. It breathes, blinks and looks towards the pointer. Turn on “Mira in 3D” in Settings, Labs.',
      vi: 'Dùng thử mèo Mira 3D trong khung trò chuyện, biết thở, chớp mắt và nhìn theo con trỏ. Bật “Mira 3D” trong Cài đặt, Thử nghiệm.',
    },
  },
  {
    id: 'switch-puts-in-place',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['nightly'],
    open: '/settings/about',
    text: {
      en: 'An app that you open by switching between Stable and Nightly can update itself now. If macOS runs it from a temporary copy, it offers to move to Applications.',
      vi: 'Ứng dụng mở ra khi chuyển giữa Stable và Nightly giờ tự cập nhật được. Nếu macOS chạy ứng dụng từ một bản sao tạm, ứng dụng sẽ đề nghị chuyển vào thư mục Ứng dụng.',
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
    id: 'update-offer-ended',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary'],
    open: '/settings/updates',
    text: {
      en: 'When no update is being offered, the Updates page says so and shows when the last offer expired. If a check fails, it gives the reason if it knows it.',
      vi: 'Khi chưa có bản cập nhật nào được cung cấp, trang Cập nhật cho biết điều đó và thời điểm lần cung cấp gần nhất hết hạn. Nếu kiểm tra không thành công, trang nêu lý do khi biết được.',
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
    id: 'lumen-keys-val',
    about: 'lumen',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/api-keys',
    text: {
      en: 'You can now save your own AI keys in this app, choose models and chat with them, and add your RMIT Val key. Keys stay on this Mac. Saving a key has been tested in code, not yet in the installed app, so tell us if the first try fails.',
      vi: 'Bạn có thể lưu khóa AI của mình trong ứng dụng này, chọn mô hình và trò chuyện với chúng, và thêm khóa RMIT Val. Khóa được giữ trên máy Mac này. Việc lưu khóa đã được thử trong mã, chưa thử trên ứng dụng đã cài, nên hãy báo cho chúng tôi nếu lần đầu không được.',
    },
  },
  {
    id: 'home-top-bar',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['canary', 'dev'],
    text: {
      en: 'On Home, Mira and Edit Home are small buttons in the top bar. Editing opens in a dialog, where you show, hide, order and size the cards.',
      vi: 'Ở Trang chủ, Mira và Sửa Trang chủ là hai nút nhỏ trên thanh trên cùng. Việc sửa mở trong một hộp thoại riêng, nơi bạn hiện, ẩn, sắp xếp và chỉnh cỡ các thẻ.',
    },
  },
  {
    id: 'mira-lumen-logo',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Mira now carries the Lumen logo everywhere in the app.',
      vi: 'Mira giờ dùng logo Lumen ở mọi nơi trong ứng dụng.',
    },
  },
  {
    id: 'settings-loads-itself',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/models',
    text: {
      en: 'In Settings, the list of Lumen pages stays folded until you open it, Models checks the available models by itself, and Updates leads to What’s new instead of repeating it.',
      vi: 'Trong Cài đặt, danh sách trang của Lumen được thu gọn cho đến khi bạn mở, trang Mô hình tự kiểm tra các mô hình khả dụng, và trang Cập nhật dẫn đến Có gì mới thay vì lặp lại nội dung.',
    },
  },
  {
    id: 'lumen-backup-export',
    about: 'lumen',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/backups',
    text: {
      en: 'You can back up a Lumen project in Settings, under Backups. Under Data, you can save its records, or its records and original files, as a file.',
      vi: 'Bạn có thể sao lưu một dự án Lumen trong Cài đặt, ở trang Bản sao lưu. Ở trang Dữ liệu, bạn có thể lưu các bản ghi, hoặc các bản ghi kèm tệp gốc, thành một tệp.',
    },
  },
  {
    id: 'updates-own-page',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/updates',
    text: {
      en: 'Settings has a page “Updates”: which build you have, when it was made, what is new in it, and how the next one gets here.',
      vi: 'Cài đặt có trang “Cập nhật”: bạn đang dùng bản dựng nào, bản đó được tạo khi nào, có gì mới và bản tiếp theo được cài ra sao.',
    },
  },
  {
    id: 'settings-own-tabs',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/sync',
    text: {
      en: 'Settings has shorter names, and Sync, Storage, Models, API Keys, Data and Backups each have a page of their own. Search still finds them by their old names.',
      vi: 'Tên các trang trong Cài đặt ngắn gọn hơn. Đồng bộ, Lưu trữ, Mô hình, Khóa API, Dữ liệu và Bản sao lưu nay có trang riêng. Bạn vẫn có thể tìm theo tên cũ.',
    },
  },
  {
    id: 'settings-lumen-open',
    about: 'lumen',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/projects',
    text: {
      en: 'Lumen’s pages in Settings, such as Projects and History, are in sight from the start. You can still fold them.',
      vi: 'Các trang của Lumen trong Cài đặt, như Dự án và Lịch sử, hiện sẵn ngay từ đầu. Bạn vẫn có thể thu gọn lại.',
    },
  },
  {
    id: 'dev-updates-said',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/about',
    text: {
      en: 'The page “About” is shorter.',
      vi: 'Trang “Giới thiệu” gọn hơn.',
    },
  },
  {
    id: 'open-source-one-page',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/open-source',
    text: {
      en: 'The page “Open source” now also names the libraries inside Lumen and their licences, and says what you may change in the app.',
      vi: 'Trang “Mã nguồn mở” nay cũng nêu các thư viện có trong Lumen cùng giấy phép của chúng và cho biết bạn được phép sửa đổi những gì trong ứng dụng.',
    },
  },
  {
    id: 'habits-faces-and-completed',
    about: 'habits',
    kind: 'better',
    channels: ['dev'],
    open: 'app',
    text: {
      en: 'Habits is calmer: your moods are coloured faces that you pick with one press, and what you finished today moves down to “Completed today”.',
      vi: 'Thói quen gọn hơn: tâm trạng là những khuôn mặt nhiều màu, chỉ cần bấm một lần để chọn, và việc đã xong được chuyển xuống mục “Đã xong hôm nay”.',
    },
  },
  {
    id: 'one-scroll-area',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'A long page now scrolls in one area. Its title stays at the top, and there is no empty space below the end.',
      vi: 'Trang dài nay chỉ cuộn trong một vùng. Tiêu đề luôn ở trên cùng và không còn khoảng trống bên dưới phần cuối.',
    },
  },
  {
    id: 'calendar-sync-state',
    about: 'calendar',
    kind: 'new',
    channels: ['dev'],
    text: {
      en: 'Your workspace calendar says when Google was synced last, and marks events from calendars that are no longer synced.',
      vi: 'Lịch trong không gian làm việc cho biết lần đồng bộ gần nhất với Google và đánh dấu sự kiện thuộc lịch không còn được đồng bộ.',
    },
    open: 'app',
  },
  {
    id: 'one-mira',
    about: 'lumen',
    kind: 'better',
    channels: ['canary', 'dev'],
    text: {
      en: 'Your assistant has one name: the app Lumen is now Mira, with the same chats, records and projects as before. A pinned Lumen stays pinned as Mira. Lumen is the engine below it and keeps its name in Settings. Rewise has become a part of Mira, so it has no entry of its own any more.',
      vi: 'Trợ lý của bạn nay chỉ có một tên: ứng dụng Lumen nay là Mira, với các cuộc trò chuyện, bản ghi và dự án như trước. Lumen đã ghim vẫn được ghim với tên Mira. Lumen là phần lõi bên dưới và giữ tên trong Cài đặt. Rewise nay là một phần của Mira nên không còn mục riêng.',
    },
  },
  {
    id: 'mira-links-here',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'Links to Mira and Rewise now open Mira in the app, also from a page of the website inside the app. On such a page, a link to Home opens the app’s own Home. The website’s Home is still there under “Open web Home” at the bottom of Home.',
      vi: 'Liên kết đến Mira và Rewise nay mở Mira ngay trong ứng dụng, kể cả từ trang web nằm trong ứng dụng. Trên những trang đó, liên kết đến Trang chủ mở Trang chủ của ứng dụng. Trang chủ trên web vẫn có ở mục “Mở Trang chủ trên web” cuối Trang chủ.',
    },
  },
  {
    id: 'home-all-open-tasks',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'If your account has many open tasks, the search on Home and the widget for today’s tasks now include more than the first few. Tasks due more than a week from now are not included yet. If they can’t be loaded, Home tells you.',
      vi: 'Nếu tài khoản có nhiều công việc chưa xong, ô tìm kiếm trên Trang chủ và tiện ích việc hôm nay giờ tính nhiều hơn vài công việc đầu tiên. Công việc có hạn sau hơn một tuần nữa chưa được tính. Nếu chưa tải được, Trang chủ sẽ báo cho bạn.',
    },
  },
  {
    id: 'home-search-without-events',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'If today’s events don’t load, the search on Home still finds your tasks and tells you what is missing. The widgets for finished tasks also count tasks that you finished only for yourself.',
      vi: 'Nếu chưa tải được sự kiện hôm nay, ô tìm kiếm trên Trang chủ vẫn tìm được công việc và cho biết còn thiếu gì. Các tiện ích về việc đã xong nay tính cả công việc bạn chỉ hoàn thành cho riêng mình.',
    },
  },
  {
    id: 'this-mac-from-home',
    about: 'tuturuuu',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'If you choose “Only on this Mac” while you are on Home, you now stay on Home. Before, Calendar could open instead.',
      vi: 'Khi chọn “Chỉ trên máy này” ở Trang chủ, nay bạn vẫn ở Trang chủ. Trước đây, Lịch có thể mở ra thay vào đó.',
    },
  },
  {
    id: 'calendar-day',
    about: 'calendar',
    kind: 'new',
    channels: ['dev'],
    open: 'app',
    text: {
      en: 'Calendar has a Day view next to Week and Month, on this Mac and in your workspaces. In Settings, under Calendar, you can choose to open with it.',
      vi: 'Lịch có thêm chế độ xem Ngày bên cạnh Tuần và Tháng, trên máy Mac này và trong không gian làm việc. Trong Cài đặt, mục Lịch, bạn có thể chọn mở Lịch theo ngày.',
    },
  },
  {
    id: 'account-pages-on-this-mac',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/public-profile',
    text: {
      en: 'The pages about your account in Settings also work while “Only on this Mac” is open.',
      vi: 'Các trang về tài khoản trong Cài đặt cũng hoạt động khi bạn đang mở “Chỉ trên máy này”.',
    },
  },
  {
    id: 'offline-switch',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/sync',
    text: {
      en: 'Offline mode has a switch in Settings, under Sync.',
      vi: 'Chế độ ngoại tuyến có công tắc riêng trong Cài đặt, mục Đồng bộ.',
    },
  },
  {
    id: 'settings-groups-fold',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/appearance',
    text: {
      en: 'The groups in the Settings sidebar fold open and shut, and stay as you left them. Lumen is now one of the apps there.',
      vi: 'Bạn có thể mở hoặc thu gọn từng nhóm ở thanh bên của Cài đặt, và chúng giữ nguyên như bạn để lại. Lumen giờ nằm trong nhóm Ứng dụng.',
    },
  },
  {
    id: 'plan-tab',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/plan',
    text: {
      en: 'Settings has a page for your plan: what you have, when it renews, how many AI credits are left, and what the other plans cost.',
      vi: 'Cài đặt nay có trang Gói và thanh toán: gói của bạn, ngày gia hạn, số tín dụng AI còn lại và giá của các gói khác.',
    },
  },
  {
    id: 'security-tab',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/security',
    text: {
      en: 'Settings has a page for security: whether an authenticator app is on, and every place where you’re signed in.',
      vi: 'Cài đặt nay có trang Bảo mật: ứng dụng xác thực có đang bật không và mọi nơi bạn đang đăng nhập.',
    },
  },
  {
    id: 'test-app-notice-closes',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    open: '/settings/whats-new',
    text: {
      en: 'You can close the notice about the test app in What’s new. It stays closed, also after a restart or an update.',
      vi: 'Bạn có thể đóng thông báo về ứng dụng thử nghiệm trong mục Có gì mới. Thông báo sẽ không hiện lại, kể cả sau khi khởi động lại hoặc cập nhật.',
    },
  },
  {
    id: 'sign-in-with-one-click',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: '“Sign in” now opens the sign-in page with one click.',
      vi: 'Nay chỉ cần bấm “Đăng nhập” một lần là trang đăng nhập mở ra.',
    },
  },
  {
    id: 'updates-without-password',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Updates of Tuturuuu (Dev) no longer ask for your Mac password.',
      vi: 'Cập nhật Tuturuuu (Dev) không còn hỏi mật khẩu máy Mac của bạn.',
    },
  },
  {
    id: 'tasks-with-this-mac',
    about: 'tasks',
    kind: 'new',
    channels: ['dev'],
    open: 'app',
    text: {
      en: 'In your personal workspace, Tasks can include this Mac: one list for both, and each task says where it’s kept. Compare counts what is new and what may be there twice. Nothing is moved.',
      vi: 'Trong không gian cá nhân, Công việc có thể gồm cả máy Mac này: một danh sách cho cả hai, mỗi việc ghi rõ được lưu ở đâu. So sánh đếm việc nào mới và việc nào có thể bị trùng. Không có gì bị di chuyển.',
    },
  },
  {
    id: 'workspace-lists-after-restart',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'After you restart Tuturuuu, Tasks and Calendar in workspaces show the last list right away while the new one loads. That copy is encrypted on this Mac.',
      vi: 'Sau khi bạn khởi động lại Tuturuuu, Công việc và Lịch trong không gian làm việc hiện ngay danh sách gần nhất trong lúc tải danh sách mới. Bản sao đó được mã hóa trên máy Mac này.',
    },
  },
  {
    id: 'workspace-tasks-all-boards',
    about: 'tasks',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Tasks of a workspace with several boards load together instead of one board after another.',
      vi: 'Công việc của không gian làm việc có nhiều bảng được tải cùng lúc thay vì lần lượt từng bảng.',
    },
  },
  {
    id: 'workspace-tasks-board-guest',
    about: 'tasks',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'If you are a guest of a single board, Tasks shows the tasks of that board.',
      vi: 'Nếu bạn là khách của riêng một bảng, Công việc hiện các việc trong bảng đó.',
    },
  },
  {
    id: 'workspace-pages-sooner',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Tasks and Calendar in workspaces show their content sooner after you open them.',
      vi: 'Công việc và Lịch trong không gian làm việc hiện nội dung sớm hơn sau khi bạn mở.',
    },
  },
  {
    id: 'public-profile-tab',
    about: 'tuturuuu',
    kind: 'new',
    channels: ['dev'],
    open: '/settings/public-profile',
    text: {
      en: 'Settings has a page for your profile: your picture, name, username and what you wrote about yourself.',
      vi: 'Cài đặt nay có trang Hồ sơ với ảnh, tên, tên người dùng và phần giới thiệu của bạn.',
    },
  },
  {
    id: 'workspace-tasks-faster',
    about: 'tasks',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Tasks of a workspace open faster: the first ones show as soon as they arrive, and the rest follow while you read. What is done loads last.',
      vi: 'Công việc của không gian làm việc mở nhanh hơn: những việc đầu tiên hiện ngay khi tải về, phần còn lại hiện dần trong lúc bạn đọc. Việc đã xong được tải sau cùng.',
    },
  },
  {
    id: 'calendar-grid-first',
    about: 'calendar',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: 'Your workspace calendar shows the week or month as soon as it’s ready, even while the sidebar is loading.',
      vi: 'Lịch trong không gian làm việc hiện tuần hoặc tháng ngay khi có dữ liệu, kể cả khi thanh bên vẫn đang tải.',
    },
    open: 'app',
  },
  {
    id: 'calendar-all-day-more',
    about: 'calendar',
    kind: 'fixed',
    channels: ['dev'],
    text: {
      en: 'Week view shows up to five all-day events per day. Select the count below them to see the rest.',
      vi: 'Chế độ xem tuần hiện tối đa năm sự kiện cả ngày cho mỗi ngày. Chọn số bên dưới để xem các sự kiện còn lại.',
    },
    open: 'app',
  },
  {
    id: 'home-open-mira-here',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
    text: {
      en: '“Open Mira” on Home now opens a chat in the app instead of the website’s Home. Your earlier chats with Mira are still on the website: choose “Open web Home” at the bottom of Home.',
      vi: '“Mở Mira” ở Trang chủ nay mở cuộc trò chuyện ngay trong ứng dụng thay vì Trang chủ trên web. Các cuộc trò chuyện trước đây với Mira vẫn ở trên web: chọn “Mở Trang chủ trên web” ở cuối Trang chủ.',
    },
  },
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
    channels: ['dev'],
    text: {
      en: 'Offline mode, in the menu at your name: you stay signed in, your apps use what is on this Mac, and Tuturuuu connects to nothing until you turn it off. Mira can’t run in it yet.',
      vi: 'Chế độ ngoại tuyến, trong trình đơn ở tên của bạn: bạn vẫn đăng nhập, các ứng dụng dùng những gì có trên máy Mac này, và Tuturuuu không kết nối tới đâu cho đến khi bạn tắt chế độ này. Mira chưa chạy được trong chế độ này.',
    },
  },
  {
    id: 'workspace-pictures',
    about: 'tuturuuu',
    kind: 'better',
    channels: ['dev'],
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
  ...EARLIER,
];
