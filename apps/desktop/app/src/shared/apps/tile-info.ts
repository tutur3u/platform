import { type AppId, isPartId, type OpenId } from './list.ts';
import { isAvailable } from './native-availability.ts';
import { isInBuild } from './only-in-dev.ts';
import { appName } from './words.ts';

type Tile = {
  connection: 'offline' | 'online' | 'both';
  en: string;
  vi: string;
};

const both = (en: string, vi: string): Tile => ({ connection: 'both', en, vi });
const online = (en: string, vi: string): Tile => ({
  connection: 'online',
  en,
  vi,
});

/**
 * Describe the destination, not the session. Only the planner and the editors
 * with local data have both a Mac and an account version. Storefront needs the web
 * to open a shop. The local LMS notice provides no offline school tools.
 */
const tiles: Record<AppId, Tile> = {
  lumen: both('Chat, records and graph', 'Trò chuyện, bản ghi và đồ thị'),
  habits: {
    connection: 'offline',
    en: 'Track daily goals',
    vi: 'Mục tiêu hằng ngày',
  },
  vision: {
    connection: 'offline',
    en: 'Photos and goals',
    vi: 'Ảnh và mục tiêu',
  },
  tasks: both('Plan tasks', 'Lên kế hoạch'),
  calendar: both('Plan events', 'Xếp lịch'),
  notes: both('Write notes', 'Ghi ý tưởng'),
  chat: online('Message your team', 'Nhắn tin nhóm'),
  meet: online('Join video calls', 'Họp video'),
  mail: online('Read and send email', 'Đọc và gửi thư'),
  drive: online('Store and share files', 'Chia sẻ tệp'),
  docs: both('Write docs', 'Soạn văn bản'),
  contacts: both('Save contacts', 'Lưu liên hệ'),
  finance: online('Track spending', 'Theo dõi thu chi'),
  forms: both('Build forms', 'Tạo biểu mẫu'),
  sheets: both('Edit tables', 'Sửa bảng tính'),
  slides: both('Create slides', 'Tạo trang chiếu'),
  whiteboards: both('Sketch ideas', 'Vẽ ý tưởng'),
  track: both('This Mac · no account', 'Mac · không đăng nhập'),
  ai: online('Test AI models', 'Thử mô hình AI'),
  learn: online('For learners', 'Dành cho người học'),
  teach: online('Teachers and lecturers', 'Giáo viên và giảng viên'),
  lms: online('School administration', 'Quản trị trường học'),
  colab: online('Write prompts', 'Luyện viết câu lệnh'),
  cms: both('Draft content', 'Soạn nội dung'),
  inventory: online('Manage stock', 'Quản lý tồn kho'),
  storefront: online('Open a shop', 'Mở cửa hàng'),
  pay: online('Manage billing', 'Quản lý hóa đơn'),
  shortener: online('Shorten links', 'Tạo liên kết ngắn'),
  git: online('Browse code', 'Xem mã nguồn'),
  tools: { connection: 'offline', en: 'QR and random IDs', vi: 'Mã QR và ID' },
  worlds: online('Explore worlds', 'Khám phá thế giới'),
};

export function tileInfo(app: OpenId, _isHere: boolean): Tile | null {
  if (!isAvailable(app)) return null;
  // Parts always open their own web address, even under a local app logo.
  if (isPartId(app))
    return online(`Open ${appName(app, 'en')}`, `Mở ${appName(app, 'vi')}`);
  // Without its page here, the tile leads to the website alone.
  return isInBuild(app) ? tiles[app] : { ...tiles[app], connection: 'online' };
}
