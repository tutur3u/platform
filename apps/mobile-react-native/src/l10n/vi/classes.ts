import type { enClasses } from '../en/classes';

export const viClasses = {
  classesTodayTitle: 'Lớp học hôm nay',
  classesTodayAllTitle: 'Tất cả lớp học hôm nay',
  classesTodayShowAll: 'Hiện tất cả',
  classesTodayShowMine: 'Lớp của tôi',
  classesTodayEmpty: 'Hôm nay không có lớp',
  classesUntitled: 'Lớp chưa đặt tên',
  classesInProgress: 'Đang diễn ra',
  classesDone: 'Đã xong',
  classesTodayStale:
    'Không thể làm mới. Đang hiển thị danh sách lớp đã lưu gần nhất.',
} as const satisfies Record<keyof typeof enClasses, string>;
