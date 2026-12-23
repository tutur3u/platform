import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ArrowUpRight, ChevronDown } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';

type Note = {
  to?: '/studio' | '/chat' | '/graph' | '/data' | '/insights';
  en: string;
  vi: string;
};

const versions: { version: string; en: string; vi: string; notes: Note[] }[] = [
  {
    version: '0.5.2',
    en: 'Your settings stay',
    vi: 'Giữ nguyên cài đặt của bạn',
    notes: [
      { en: 'The theme, language, sidebar and other choices made in the Mac app are kept after Lumen quits or updates.',
        vi: 'Giao diện, ngôn ngữ, thanh bên và các lựa chọn khác trong ứng dụng Mac được giữ lại sau khi thoát hoặc cập nhật Lumen.' },
    ],
  },
  {
    version: '0.5.1',
    en: 'Starts on busy Macs',
    vi: 'Khởi động được trên máy Mac đang bận',
    notes: [
      { en: 'Lumen waits longer while a busy Mac is still checking its files, instead of closing.',
        vi: 'Lumen chờ lâu hơn khi máy Mac đang bận kiểm tra tệp, thay vì tự đóng.' },
      { en: 'If Lumen cannot start, a message says so and shows where the details are.',
        vi: 'Nếu không mở được, Lumen hiện thông báo và cho biết chi tiết nằm ở đâu.' },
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
      { to: '/chat', en: 'Chat opens a fresh prompt. Choose Resume last chat in Chat & memory to pick up where you left off.',
        vi: 'Mở Chat để bắt đầu cuộc trò chuyện mới. Chọn mở lại cuộc trò chuyện gần nhất trong Chat và bộ nhớ để tiếp tục.' },
      { to: '/data', en: 'Use the pencil next to a dataset name to edit its icon, name and fields.',
        vi: 'Dùng bút chì cạnh tên bộ dữ liệu để sửa biểu tượng, tên và các trường.' },
      { en: 'Set a monthly budget in Settings in one of 12 currencies. Check spend and the exchange rate date in Insights.',
        vi: 'Đặt ngân sách hàng tháng với một trong 12 loại tiền tệ trong Cài đặt. Xem chi phí và ngày cập nhật tỷ giá trong Thống kê.' },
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

export function ChangelogView() {
  const { t, language } = useI18n();
  const installed = useQuery(metaQuery).data?.version;
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 md:p-7">
      <Link to="/guide" className="inline-flex items-center gap-1 rounded text-muted-foreground text-sm hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" />{t('changes.guide')}
      </Link>
      <h1 className="font-semibold text-2xl tracking-tight">{t('changes.title')}</h1>
      {versions.map((release, index) => (
        <section key={release.version}>
          {index === 1 && <h2 className="mb-3 font-medium text-muted-foreground text-sm">{t('changes.earlier')}</h2>}
          <details className="group rounded-2xl border bg-card" open={index === 0}>
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 focus-visible:outline-2 focus-visible:outline-ring">
              <div className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-2 font-mono text-muted-foreground text-xs">
                  v{release.version}
                  {installed === release.version && <Badge variant="secondary">{t('changes.installed')}</Badge>}
                </span>
                <span className="block font-semibold">{release[language]}</span>
              </div>
              <ChevronDown className="size-4 shrink-0 group-open:rotate-180 motion-safe:transition-transform" aria-hidden="true" />
            </summary>
            <ul className="mx-4 divide-y border-t pb-1 text-sm leading-relaxed">
              {release.notes.map((note) => (
                <li key={note.en}>
                  {note.to ? (
                    <Link to={note.to} className="flex items-center gap-4 rounded-md py-3 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                      <span className="flex-1">{note[language]}</span>
                      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  ) : <p className="py-3">{note[language]}</p>}
                </li>
              ))}
            </ul>
          </details>
        </section>
      ))}
    </main>
  );
}
