import { en as enTeam, vi as viTeam } from './team';

/** Settings, Labs: experiments that a person can turn on, with what they open. */
export const en = {
  'place.labs': 'Labs',
  'place.words.labs': 'labs experiments beta try new tabs search home',
  'labs.title': 'Experiments',
  'labs.hint': 'They may change or go away.',
  'labs.tabs': 'Tabs',
  'labs.tabsHint': 'Keep several pages open and switch between them.',
  'labs.search': 'Search all apps',
  'labs.searchHint':
    'Find what is on this Mac in one place, with ⌘K. Lumen is not searched yet.',
  'labs.home': 'New Home',
  'labs.homeHint':
    'Your day and your open tasks at a glance. The chat field is still on today’s Home.',
  'labs.computer': 'Computer use',
  'labs.computerHint':
    'Show Computer use in the app menu until you quit. Choose Read only or Full access there. Press Control–Option–Esc to stop.',
  'labs.failed': 'That did not work. Try again.',
  ...enTeam,
} as const;

export const vi: Record<keyof typeof en, string> = {
  'place.labs': 'Thử nghiệm',
  'place.words.labs': 'thử nghiệm tính năng mới thẻ tìm kiếm trang chủ',
  'labs.title': 'Các thử nghiệm',
  'labs.hint': 'Có thể thay đổi hoặc bị gỡ bỏ.',
  'labs.tabs': 'Thẻ',
  'labs.tabsHint': 'Mở nhiều trang cùng lúc và chuyển qua lại giữa chúng.',
  'labs.search': 'Tìm trong mọi ứng dụng',
  'labs.searchHint':
    'Tìm nội dung trên máy Mac này ở một nơi bằng ⌘K. Chưa tìm được trong Lumen.',
  'labs.home': 'Trang chủ mới',
  'labs.homeHint':
    'Xem nhanh lịch hôm nay và công việc đang mở. Ô trò chuyện vẫn ở Trang chủ hiện tại.',
  'labs.computer': 'Sử dụng máy tính',
  'labs.computerHint':
    'Hiện trong menu ứng dụng đến khi thoát. Chọn Chỉ đọc hoặc Toàn quyền tại đó. Nhấn Control–Option–Esc để dừng.',
  'labs.failed': 'Chưa thực hiện được. Hãy thử lại.',
  ...viTeam,
};
