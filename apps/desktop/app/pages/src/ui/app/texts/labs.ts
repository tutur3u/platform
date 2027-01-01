import { en as enTeam, vi as viTeam } from './team';

/** Settings, Labs: experiments that a person can turn on, with what they open. */
export const en = {
  'place.labs': 'Labs',
  'place.words.labs':
    'labs experiments beta try new tabs search home mira 3d figure',
  'labs.title': 'Experiments',
  'labs.hint': 'They may change or go away.',
  'labs.tabs': 'Tabs',
  'labs.tabsHint': 'Keep several pages open and switch between them.',
  'labs.search': 'Search all apps',
  'labs.searchHint':
    'Find what is on this Mac in one place, with ⌘K. Chats with Mira are not searched yet.',
  'labs.home': 'New Home',
  'labs.homeHint':
    'Your day and your open tasks at a glance. The chat field is still on today’s Home.',
  'labs.stage': 'Mira in 3D',
  'labs.stageHint':
    'Mira as a 3D cat in the chat that breathes, blinks and looks towards the pointer.',
  'labs.stageBy': 'Mira’s cat by Tuturuuu, an early version.',
  'labs.stageMissing': 'No figure shows: its file is not on this Mac.',
  'labs.stageDamaged':
    'No figure shows: its file on this Mac is damaged or not the right one.',
  'stage.placeholder': 'Mira, early version',
  'stage.hide': 'Hide the figure until you reopen Tuturuuu',
  'labs.computer': 'Computer use',
  'labs.computerHint':
    'Show Computer use in the app menu until you quit. Choose Read only or Full access there. Press Control–Option–Esc to stop.',
  'labs.failed': 'That did not work. Try again.',
  ...enTeam,
} as const;

export const vi: Record<keyof typeof en, string> = {
  'place.labs': 'Thử nghiệm',
  'place.words.labs':
    'thử nghiệm tính năng mới thẻ tìm kiếm trang chủ mira 3d nhân vật',
  'labs.title': 'Các thử nghiệm',
  'labs.hint': 'Có thể thay đổi hoặc bị gỡ bỏ.',
  'labs.tabs': 'Thẻ',
  'labs.tabsHint': 'Mở nhiều trang cùng lúc và chuyển qua lại giữa chúng.',
  'labs.search': 'Tìm trong mọi ứng dụng',
  'labs.searchHint':
    'Tìm nội dung trên máy Mac này ở một nơi bằng ⌘K. Chưa tìm được trong các cuộc trò chuyện với Mira.',
  'labs.home': 'Trang chủ mới',
  'labs.homeHint':
    'Xem nhanh lịch hôm nay và công việc đang mở. Ô trò chuyện vẫn ở Trang chủ hiện tại.',
  'labs.stage': 'Mira 3D',
  'labs.stageHint':
    'Mira là chú mèo 3D trong khung trò chuyện, biết thở, chớp mắt và nhìn theo con trỏ.',
  'labs.stageBy': 'Mèo Mira của Tuturuuu, bản thử nghiệm.',
  'labs.stageMissing':
    'Chưa hiện được nhân vật: máy Mac này chưa có tệp của nhân vật.',
  'labs.stageDamaged':
    'Chưa hiện được nhân vật: tệp trên máy Mac này bị hỏng hoặc không đúng.',
  'stage.placeholder': 'Mira, bản thử nghiệm',
  'stage.hide': 'Ẩn nhân vật cho đến khi mở lại Tuturuuu',
  'labs.computer': 'Sử dụng máy tính',
  'labs.computerHint':
    'Hiện trong menu ứng dụng đến khi thoát. Chọn Chỉ đọc hoặc Toàn quyền tại đó. Nhấn Control–Option–Esc để dừng.',
  'labs.failed': 'Chưa thực hiện được. Hãy thử lại.',
  ...viTeam,
};
