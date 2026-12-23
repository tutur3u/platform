type Note = {
  to?: '/home' | '/autopilot' | '/notes' | '/profile' | '/studio' | '/chat' | '/graph' | '/data' | '/insights';
  en: string;
  vi: string;
};

export interface Version { version: string; en: string; vi: string; notes: Note[] }

/** What each version brought, the newest first. */
export const VERSIONS: readonly Version[] = [
  {
    version: '0.6.0',
    en: 'Lumen that keeps up on its own',
    vi: 'Lumen tự theo kịp công việc của bạn',
    notes: [
      { to: '/home', en: 'Home shows the big picture: how complete and connected your knowledge is, what changed and what to do next.',
        vi: 'Trang chủ cho thấy toàn cảnh: kiến thức của bạn đầy đủ và liên kết đến đâu, có gì thay đổi và nên làm gì tiếp theo.' },
      { to: '/autopilot', en: 'Connect folders or zip files. Autopilot reads them, suggests what belongs together and keeps a timeline you can undo.',
        vi: 'Kết nối thư mục hoặc tệp zip. Tự động đọc nội dung, gợi ý những phần nên liên kết và ghi lại dòng thời gian để bạn hoàn tác.' },
      { en: 'The chat bubble is on every page. Ask a question, or drop in a note, task, link or file and it is saved where it belongs.',
        vi: 'Ô trò chuyện có trên mọi trang. Đặt câu hỏi, hoặc thả ghi chú, công việc, liên kết hay tệp vào để lưu đúng chỗ.' },
      { to: '/notes', en: 'Notes are formatted while you write. Turn on Notes, Tasks and Calendar in Settings, under General.',
        vi: 'Ghi chú hiển thị định dạng ngay khi bạn viết. Bật Ghi chú, Công việc và Lịch trong Cài đặt, mục Chung.' },
      { to: '/profile', en: 'Tell Lumen about you and your organization, so chats start with the right context.',
        vi: 'Giới thiệu về bạn và tổ chức để các cuộc trò chuyện bắt đầu với đúng bối cảnh.' },
      { en: 'Delete a project or workspace in Settings, under Workspaces. It can be restored for 30 days.',
        vi: 'Xóa dự án hoặc không gian làm việc trong Cài đặt, mục Không gian làm việc. Bạn có thể khôi phục trong 30 ngày.' },
      { en: 'This version stores your data in a new way, so older versions cannot open it. Lumen made a backup before the change and keeps the five newest. Copy that one to another place if you may want to go back.',
        vi: 'Phiên bản này lưu dữ liệu theo cách mới, nên các phiên bản cũ không mở được dữ liệu này. Lumen đã tạo bản sao lưu trước khi thay đổi và giữ năm bản mới nhất. Hãy chép bản đó sang nơi khác nếu bạn có thể muốn quay lại.' },
      { en: 'Going back means restoring that backup. What you changed since the update is lost, and records you deleted for good since then come back. Make a full export first.',
        vi: 'Quay lại nghĩa là khôi phục bản sao lưu đó. Những gì bạn thay đổi từ khi cập nhật sẽ mất, và các bản ghi bạn đã xóa vĩnh viễn từ lúc đó sẽ xuất hiện trở lại. Hãy xuất toàn bộ dữ liệu trước.' },
      { en: 'In the Mac app, Dictate and Talk are not available yet. They work in the command-line version of Lumen, which opens in your browser and keeps its own data.',
        vi: 'Trong ứng dụng cho Mac, Đọc để nhập và Trò chuyện bằng giọng nói chưa dùng được. Hai tính năng này hoạt động trong phiên bản dòng lệnh của Lumen. Phiên bản đó mở trong trình duyệt và giữ dữ liệu riêng.' },
      { en: 'Other programs running under your Mac account may be able to reach what Lumen can reach there, possibly including your saved keys. A coming update narrows this.',
        vi: 'Các chương trình khác chạy trong tài khoản Mac của bạn có thể truy cập những gì Lumen truy cập được ở đó, có thể gồm cả khóa đã lưu. Một bản cập nhật sắp tới sẽ thu hẹp điều này.' },
    ],
  },
  {
    version: '0.5.0',
    en: 'A Mac app and looks you can switch',
    vi: 'Ứng dụng cho Mac và giao diện tùy chọn',
    notes: [
      { en: 'Lumen for Mac opens in its own window and updates itself. Everyone can download it from tuturuuu.com/download.',
        vi: 'Lumen cho Mac mở trong cửa sổ riêng và tự cập nhật. Mọi người có thể tải tại tuturuuu.com/download.' },
      { en: 'Switch between the Classic and Sorbet designs in Settings. Classic follows the Tuturuuu brand and is the new default.',
        vi: 'Chuyển giữa thiết kế Classic và Sorbet trong Cài đặt. Classic theo thương hiệu Tuturuuu và là mặc định mới.' },
      { en: 'Pick a theme profile, or save your own design, colors, brightness and text size under a name.',
        vi: 'Chọn một hồ sơ giao diện, hoặc lưu thiết kế, màu sắc, độ sáng và cỡ chữ của bạn dưới một tên riêng.' },
    ],
  },
  {
    version: '0.4.0',
    en: 'Quicker starts and simpler settings',
    vi: 'Bắt đầu nhanh, cài đặt gọn hơn',
    notes: [
      { to: '/chat', en: 'Chat opens a fresh prompt. Choose Resume last chat in Settings > Chat to pick up where you left off.',
        vi: 'Mở Chat để bắt đầu cuộc trò chuyện mới. Chọn mở lại cuộc trò chuyện gần nhất trong Cài đặt > Chat để tiếp tục.' },
      { to: '/data', en: 'Use the pencil next to a dataset name to edit its icon, name and fields.',
        vi: 'Dùng bút chì cạnh tên bộ dữ liệu để sửa biểu tượng, tên và các trường.' },
      { en: 'Set a monthly budget in Settings in one of 12 currencies. Check spend and the exchange rate date under Usage.',
        vi: 'Đặt ngân sách hàng tháng với một trong 12 loại tiền tệ trong Cài đặt. Xem chi phí và ngày cập nhật tỷ giá trong Mức sử dụng.' },
      { en: 'The sidebar slides over your work. When an update is available, review it from the notification before restarting.',
        vi: 'Thanh bên trượt lên trên nội dung. Khi có bản cập nhật, xem lại từ thông báo trước khi khởi động lại.' },
    ],
  },
  {
    version: '0.3.0',
    en: 'Separate projects and reusable knowledge',
    vi: 'Dự án riêng và kiến thức dùng lại',
    notes: [
      { to: '/data', en: 'Group projects into workspaces. Each project keeps its own records, chats and model keys on this device.',
        vi: 'Nhóm các dự án theo không gian làm việc. Mỗi dự án lưu riêng dữ liệu, hội thoại và khóa AI trên thiết bị này.' },
      { to: '/studio', en: 'Choose memories and a skill for each chat. Enable local plugins and review connections suggested by Dreaming.',
        vi: 'Chọn ký ức và một kỹ năng cho từng cuộc trò chuyện. Bật tiện ích cục bộ và xem các liên kết do Dreaming đề xuất.' },
      { en: 'Connect a local MCP client with bun run lumen mcp. Write access and model calls are separate options.',
        vi: 'Kết nối ứng dụng MCP cục bộ bằng lệnh bun run lumen mcp. Quyền ghi và gọi mô hình được bật riêng.' },
    ],
  },
  {
    version: '0.2.0',
    en: 'Explore your data in conversation',
    vi: 'Khám phá dữ liệu qua hội thoại',
    notes: [
      { to: '/chat', en: 'Reply to a message, preview a source and follow research steps. Review proposed records and links before saving.',
        vi: 'Trả lời tin nhắn, xem trước nguồn và theo dõi các bước nghiên cứu. Xem lại bản ghi và liên kết đề xuất trước khi lưu.' },
      { to: '/graph', en: 'Inspect a graph node, follow connections and return to the same view. Browse changes over time.',
        vi: 'Xem chi tiết một nút, lần theo liên kết rồi trở lại đúng vị trí trên đồ thị. Xem thay đổi theo thời gian.' },
      { to: '/data', en: 'Generate labeled synthetic samples across industries. Analyze selected rows and ask about just those records.',
        vi: 'Tạo dữ liệu giả lập có nhãn cho nhiều ngành. Phân tích và đặt câu hỏi riêng về các hàng đã chọn.' },
      { en: 'Manage saved keys in one list. Turn on chat learning or use Gemini voice and dictation with your consent.',
        vi: 'Quản lý các khóa đã lưu trong một danh sách. Bật học từ hội thoại hoặc dùng giọng nói và chuyển lời nói thành văn bản với Gemini khi bạn đồng ý.' },
    ],
  },
  {
    version: '0.1.0',
    en: 'Local datasets and sources',
    vi: 'Bộ dữ liệu và nguồn cục bộ',
    notes: [
      { to: '/data', en: 'Create datasets and personalize their icons. Keep icons when moving data with JSON snapshots.',
        vi: 'Tạo bộ dữ liệu và chọn biểu tượng riêng. Giữ lại biểu tượng khi chuyển dữ liệu bằng bản chụp JSON.' },
      { to: '/chat', en: 'Open cited records from numbered references with dataset icons.',
        vi: 'Mở bản ghi được trích dẫn từ số tham chiếu có biểu tượng bộ dữ liệu.' },
    ],
  },
];
